use std::sync::Arc;

use anyhow::{Context, Result};
use parking_lot::RwLock;

use crate::api;
use crate::bluetooth::{self, ConnectionState};
use crate::config::{self, Config};
use crate::core::{history::SqliteHistory, Engine};
use crate::integrations::IntegrationManager;

/// Handle returned to the app so it can interact with the running daemon.
pub struct DaemonHandle {
    pub engine: Arc<Engine>,
    pub config: Arc<RwLock<Config>>,
    pub integrations: Arc<IntegrationManager>,
    pub config_file: std::path::PathBuf,
    pub data_dir: std::path::PathBuf,
}

/// Start the daemon using OS-standard directories (desktop / CLI).
pub async fn start() -> Result<DaemonHandle> {
    let project = config::project_dirs()?;
    let config_dir = project.config_dir().to_path_buf();
    let data_dir = project.data_dir().to_path_buf();
    start_with_paths(config_dir, data_dir).await
}

/// Start the daemon with explicit directory paths (required on mobile where
/// `ProjectDirs` cannot determine OS standard directories before Tauri has
/// initialised the Android environment).
pub async fn start_with_paths(
    config_dir: std::path::PathBuf,
    data_dir: std::path::PathBuf,
) -> Result<DaemonHandle> {
    let config_file = config_dir.join("config.toml");
    std::fs::create_dir_all(&config_dir)
        .with_context(|| format!("creating config dir {}", config_dir.display()))?;
    std::fs::create_dir_all(&data_dir)
        .with_context(|| format!("creating data dir {}", data_dir.display()))?;

    let config = Config::load_from(&config_file)?;
    let api_cfg = config.api.clone();
    let auto_connect = config.bluetooth.device_address.clone();
    let auto_reconnect = config.bluetooth.auto_reconnect;
    let config = Arc::new(RwLock::new(config));

    let source = bluetooth::default_source();
    let db_path = data_dir.join("history.db");
    let history = Arc::new(SqliteHistory::open(db_path).await?);
    let engine = Engine::new(source, history, config.clone());

    if api_cfg.http_enabled {
        let engine = engine.clone();
        let bind = api_cfg.http_bind.clone();
        let token = api_cfg.api_token.clone();
        tokio::spawn(async move {
            if let Err(e) = api::http::serve(engine, bind, token).await {
                tracing::error!(error = %e, "HTTP API exited");
            }
        });
    }
    if api_cfg.socket_enabled {
        let path = match &api_cfg.socket_path {
            Some(p) => p.clone(),
            None => data_dir.join("heartkick.sock"),
        };
        let engine = engine.clone();
        tokio::spawn(async move {
            if let Err(e) = api::socket::serve(engine, path).await {
                tracing::error!(error = %e, "IPC socket exited");
            }
        });
    }

    // Start hot-reloadable integration manager (webhooks, OSC, Prometheus, overlay).
    let integrations = IntegrationManager::start(engine.clone(), &config.read(), data_dir.clone()).await;

    if let Some(addr) = auto_connect {
        if auto_reconnect {
            let engine_cl = engine.clone();
            let config_cl = config.clone();
            tokio::spawn(async move {
                let mut delay = std::time::Duration::from_secs(3);
                loop {
                    let (still_enabled, target_addr) = {
                        let c = config_cl.read();
                        (c.bluetooth.auto_reconnect, c.bluetooth.device_address.clone())
                    };
                    if !still_enabled || target_addr.as_deref() != Some(addr.as_str()) {
                        break;
                    }
                    // Stop if user already connected to a device manually.
                    if engine_cl.snapshot().state == ConnectionState::Connected {
                        break;
                    }
                    match engine_cl.connect(addr.clone()).await {
                        Ok(()) => break,
                        Err(e) => {
                            tracing::warn!(error = %e, address = %addr, "auto connect failed; retrying");
                            tokio::time::sleep(delay).await;
                            delay = (delay * 2).min(std::time::Duration::from_secs(20));
                        }
                    }
                }
            });
        }
    }

    Ok(DaemonHandle {
        engine,
        config,
        integrations,
        config_file,
        data_dir,
    })
}

/// Block forever running the daemon.
pub async fn run_forever() -> Result<()> {
    let _handle = start().await?;
    let _ = tokio::signal::ctrl_c().await;
    tracing::info!("shutting down");
    Ok(())
}
