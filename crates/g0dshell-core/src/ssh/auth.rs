use super::known_hosts::Verifier;
use crate::{AuthType, HostRecord, store::Store};
use anyhow::{Context, Result, bail, ensure};
use russh::{
    client::{Handle, KeyboardInteractiveAuthResponse as Reply},
    keys::{
        self, PrivateKeyWithHashAlg,
        agent::{AgentIdentity, client::AgentClient},
    },
};
use std::{path::PathBuf, sync::Arc};

pub(super) async fn authenticate(
    client: &mut Handle<Verifier>,
    host: &HostRecord,
    db: &Store,
) -> Result<()> {
    let user = host.username.as_str();
    let secret = if host.auth_type != AuthType::Agent {
        db.secret(&host.id)?
    } else {
        None
    };
    let password = || {
        secret
            .as_ref()
            .map(|s| s.as_str())
            .context("No saved credential")
    };
    let accepted = match host.auth_type {
        AuthType::Password => client
            .authenticate_password(user, password()?)
            .await?
            .success(),
        AuthType::Key => {
            let path = host
                .key_path
                .as_deref()
                .context("Missing private key path")?;
            let path = match path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) {
                Some(tail) => dirs::home_dir()
                    .context("Missing home directory")?
                    .join(tail),
                None => PathBuf::from(path),
            };
            let key = tokio::task::spawn_blocking(move || {
                keys::load_secret_key(path, secret.as_ref().map(|s| s.as_str()))
            })
            .await?
            .map_err(|_| anyhow::anyhow!("Cannot load private key. Check path and passphrase"))?;
            let hash = client.best_supported_rsa_hash().await?.flatten();
            client
                .authenticate_publickey(user, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
                .await?
                .success()
        }
        AuthType::KeyboardInteractive => {
            let mut response = client
                .authenticate_keyboard_interactive_start(user, None)
                .await?;
            let mut answered = false;
            loop {
                match response {
                    Reply::Success => break true,
                    Reply::Failure { .. } => break false,
                    Reply::InfoRequest { prompts, .. } => {
                        // The Phase 1 IPC carries one stored, non-echoing answer.
                        // Never replay it for subsequent challenges or a visible field.
                        let answers = match prompts.as_slice() {
                            [] => vec![],
                            [p] if !answered && !p.echo => {
                                answered = true;
                                vec![password()?.to_owned()]
                            }
                            _ => bail!("Additional keyboard-interactive challenge required"),
                        };
                        response = client
                            .authenticate_keyboard_interactive_respond(answers)
                            .await?;
                    }
                }
            }
        }
        AuthType::Agent => agent(client, user).await?,
    };
    ensure!(accepted, "SSH authentication rejected");
    Ok(())
}

async fn agent(client: &mut Handle<Verifier>, user: &str) -> Result<bool> {
    #[cfg(windows)]
    let mut agent = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await?;
    #[cfg(unix)]
    let mut agent = AgentClient::connect_env().await?;
    let hash = client.best_supported_rsa_hash().await?.flatten();
    for identity in agent.request_identities().await? {
        if let AgentIdentity::PublicKey { key, .. } = identity {
            let hash = if key.algorithm().is_rsa() { hash } else { None };
            if client
                .authenticate_publickey_with(user, key, hash, &mut agent)
                .await?
                .success()
            {
                return Ok(true);
            }
        }
    }
    Ok(false)
}
