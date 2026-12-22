//! Integration framework. The [`Integration`] trait is intentionally tiny so
//! adding a new sink is as small as one struct + one `impl`.

pub mod osc;
pub mod overlay;
pub mod prometheus;
pub mod webhook;

use std::path::PathBuf;
use std::sync::Arc;

use anyhow::Result;
use async_trait::async_trait;
use parking_lot::RwLock;
use tokio::sync::Mutex;
use tokio_stream::StreamExt;

use crate::config::Config;
use crate::core::{Engine, EngineEvent};

#[async_trait]
pub trait Integration: Send + Sync {
    /// Stable identifier shown to users.
    fn name(&self) -> &str;
    /// Whether the integration should be invoked for this event.
    fn wants(&self, _event: &EngineEvent) -> bool {
        true
    }
    /// Handle an event. Errors are logged but never propagated.
    async fn handle(&self, event: &EngineEvent);
}

/// Holds the integrations enabled for the running engine and dispatches events
/// to them on a single background task.
pub struct Registry {
    integrations: Vec<Arc<dyn Integration>>,
}

impl Registry {
    pub fn new(integrations: Vec<Arc<dyn Integration>>) -> Arc<Self> {
        Arc::new(Self { integrations })
    }

    pub fn list(&self) -> Vec<&str> {
        self.integrations.iter().map(|i| i.name()).collect()
    }

    /// Build the registry from the live config.
    pub fn from_config(
        cfg: &crate::config::Config,
        engine: &std::sync::Arc<crate::core::Engine>,
    ) -> Arc<Self> {
        let mut out: Vec<Arc<dyn Integration>> = Vec::new();
        for w in &cfg.integrations.webhooks {
            if w.enabled {
                out.push(Arc::new(webhook::WebhookIntegration::new(w.clone())));
            }
        }
        if cfg.integrations.osc.enabled {
            out.push(Arc::new(osc::OscIntegration::new(
                cfg.integrations.osc.clone(),
            )));
        }
        if let Some(push) = &cfg.integrations.prometheus.push {
            if push.enabled && !push.url.is_empty() {
                out.push(Arc::new(prometheus::PrometheusPushIntegration::new(
                    push.clone(),
                    engine.clone(),
                )));
            }
        }
        Self::new(out)
    }

    /// Spawn the dispatch task. Returns immediately.
    pub fn spawn(self: Arc<Self>, engine: Arc<Engine>) {
        if self.integrations.is_empty() {
            return;
        }
        tokio::spawn(async move {
            let mut stream = Box::pin(crate::api::event_stream(&engine));
            while let Some(evt) = stream.next().await {
                for integ in &self.integrations {
                    if integ.wants(&evt) {
                        integ.handle(&evt).await;
                    }
                }
            }
        });
    }
}

struct ManagedServer {
    bind: String,
    handle: actix_web::dev::ServerHandle,
}

/// Manages all runtime integrations (event-driven sinks + standalone HTTP servers)
/// and supports hot-reloading them whenever configuration changes without restarting.
pub struct IntegrationManager {
    engine: Arc<Engine>,
    data_dir: PathBuf,
    active_registry: Arc<RwLock<Arc<Registry>>>,
    overlay_server: Mutex<Option<ManagedServer>>,
    prometheus_server: Mutex<Option<ManagedServer>>,
}

impl IntegrationManager {
    /// Start the integration manager with initial configuration.
    pub async fn start(engine: Arc<Engine>, cfg: &Config, data_dir: PathBuf) -> Arc<Self> {
        let initial_registry = Registry::from_config(cfg, &engine);
        tracing::info!(integrations = ?initial_registry.list(), "integrations loaded");

        let active_registry = Arc::new(RwLock::new(initial_registry));

        // Permanent event dispatcher that reads the current active_registry on each event.
        {
            let engine_cl = engine.clone();
            let reg_slot = active_registry.clone();
            tokio::spawn(async move {
                let mut stream = Box::pin(crate::api::event_stream(&engine_cl));
                while let Some(evt) = stream.next().await {
                    let reg = reg_slot.read().clone();
                    for integ in &reg.integrations {
                        if integ.wants(&evt) {
                            integ.handle(&evt).await;
                        }
                    }
                }
            });
        }

        let mgr = Arc::new(Self {
            engine,
            data_dir,
            active_registry,
            overlay_server: Mutex::new(None),
            prometheus_server: Mutex::new(None),
        });

        if let Err(e) = mgr.reload_servers(cfg).await {
            tracing::error!(error = %e, "initial integration server startup encountered an error");
        }

        mgr
    }

    /// Hot-reload all integrations from updated configuration without restarting the app.
    pub async fn reload(&self, cfg: &Config) -> Result<()> {
        let next_registry = Registry::from_config(cfg, &self.engine);
        tracing::info!(integrations = ?next_registry.list(), "integrations hot-reloaded");
        *self.active_registry.write() = next_registry;

        self.reload_servers(cfg).await
    }

    async fn reload_servers(&self, cfg: &Config) -> Result<()> {
        // Reload Overlay HTTP server
        {
            let mut slot = self.overlay_server.lock().await;
            let want_enabled = cfg.integrations.overlay.enabled;
            let want_bind = cfg.integrations.overlay.bind.clone();

            let need_stop = match slot.as_ref() {
                Some(running) => !want_enabled || running.bind != want_bind,
                None => false,
            };
            if need_stop {
                if let Some(running) = slot.take() {
                    running.handle.stop(false).await;
                }
            }
            if want_enabled && slot.is_none() {
                let custom_html_path = self.data_dir.join("overlay.html");
                let handle =
                    overlay::spawn_server(self.engine.clone(), want_bind.clone(), custom_html_path)
                        .await?;
                *slot = Some(ManagedServer {
                    bind: want_bind,
                    handle,
                });
            }
        }

        // Reload Prometheus HTTP server
        {
            let mut slot = self.prometheus_server.lock().await;
            let want_enabled = cfg.integrations.prometheus.enabled;
            let want_bind = cfg.integrations.prometheus.bind.clone();

            let need_stop = match slot.as_ref() {
                Some(running) => !want_enabled || running.bind != want_bind,
                None => false,
            };
            if need_stop {
                if let Some(running) = slot.take() {
                    running.handle.stop(false).await;
                }
            }
            if want_enabled && slot.is_none() {
                let handle =
                    prometheus::spawn_server(self.engine.clone(), want_bind.clone()).await?;
                *slot = Some(ManagedServer {
                    bind: want_bind,
                    handle,
                });
            }
        }

        Ok(())
    }
}
