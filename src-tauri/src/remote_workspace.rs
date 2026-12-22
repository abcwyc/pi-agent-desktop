use crate::native_prefs::{is_inline_frame_document, same_origin};
use tauri::{
    webview::NewWindowResponse, AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder,
};

fn workspace_origin(value: &str) -> Result<Url, String> {
    let url = Url::parse(value).map_err(|_| "Invalid address")?;
    if url.scheme() != "https" || url.origin().ascii_serialization() != value {
        return Err("Expected a canonical HTTPS origin".into());
    }
    Ok(url)
}

fn profile_bytes(id: &str) -> Result<[u8; 16], String> {
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid profile".into());
    }
    let mut bytes = [0; 16];
    for (i, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&id[2 * i..2 * i + 2], 16).map_err(|_| "Invalid profile")?;
    }
    Ok(bytes)
}

// Async to avoid blocking the WebView2 UI thread while creating another window.
#[tauri::command]
pub async fn open_remote_workspace(
    app: AppHandle,
    origin: String,
    id: String,
    name: String,
) -> Result<(), String> {
    let url = workspace_origin(&origin)?;
    let _profile = profile_bytes(&id)?;
    let label = format!("remote-{id}");
    if let Some(window) = app.get_webview_window(&label) {
        window.unminimize().map_err(|e| e.to_string())?;
        return window.set_focus().map_err(|e| e.to_string());
    }
    let builder = WebviewWindowBuilder::new(&app, label, WebviewUrl::External(url.clone()))
        .title(format!("Pi · {origin} · {name}"))
        .inner_size(1280.0, 840.0)
        .disable_drag_drop_handler()
        .initialization_script(
            "Object.defineProperty(window,'__PI_REMOTE_WORKSPACE__',{value:true});",
        )
        .on_navigation(move |target| same_origin(target, &url) || is_inline_frame_document(target))
        .on_new_window(|_, _| NewWindowResponse::Deny);
    #[cfg(not(target_os = "macos"))]
    let builder = {
        let dir = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("remote-workspaces")
            .join(id);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        builder.data_directory(dir)
    };
    #[cfg(target_os = "macos")]
    let builder = if objc2::available!(macos = 14.0) {
        builder.data_store_identifier(_profile)
    } else {
        builder.incognito(true)
    };
    builder.build().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_workspace_only_accepts_origins_and_safe_profile_ids() {
        assert!(workspace_origin("https://pi.example:8443").is_ok());
        for invalid in [
            "http://pi.example",
            "https://me@pi.example",
            "https://pi.example/api",
            "file:///tmp",
            "https://pi.example?key",
        ] {
            assert!(workspace_origin(invalid).is_err());
        }
        assert!(profile_bytes("../other").is_err());
        assert!(profile_bytes(&"a".repeat(32)).is_ok());
    }
}
