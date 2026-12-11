use axum::{
    body::Body,
    extract::{Path as AxumPath, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::RwLock;

#[derive(Clone)]
pub struct ServerState {
    pub session_token: String,
    pub active_bundle_dir: Arc<RwLock<PathBuf>>,
    pub fonts_dir: PathBuf,
}

pub fn build_router(state: ServerState) -> Router {
    Router::new()
        .route("/{token}/bundle", get(serve_bundle_index))
        .route("/{token}/bundle/", get(serve_bundle_index))
        .route("/{token}/bundle/{*path}", get(serve_bundle_file))
        .route("/{token}/fonts/{*path}", get(serve_font_file))
        .with_state(state)
}

pub async fn start(
    session_token: String,
    active_bundle_dir: Arc<RwLock<PathBuf>>,
    fonts_dir: PathBuf,
) -> Result<u16, String> {
    let state = ServerState {
        session_token,
        active_bundle_dir,
        fonts_dir,
    };

    let app = build_router(state);
    let addr: SocketAddr = ([127, 0, 0, 1], 0).into();
    let listener = TcpListener::bind(addr)
        .await
        .map_err(|e| format!("Failed to bind local loopback server: {}", e))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read bound port: {}", e))?
        .port();

    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app).await {
            tracing::error!("local_server terminated: {}", e);
        }
    });

    Ok(port)
}

async fn serve_bundle_index(
    State(state): State<ServerState>,
    AxumPath(token): AxumPath<String>,
) -> Response {
    if token != state.session_token {
        return forbidden();
    }
    let root = state.active_bundle_dir.read().await.clone();
    serve_from_root(&root, "index.html", HtmlBridgeMode::Index).await
}

async fn serve_bundle_file(
    State(state): State<ServerState>,
    AxumPath((token, rel_path)): AxumPath<(String, String)>,
) -> Response {
    if token != state.session_token {
        return forbidden();
    }
    let root = state.active_bundle_dir.read().await.clone();
    let trimmed = rel_path.trim_start_matches("./");
    let mode = if trimmed == "index.html" {
        HtmlBridgeMode::Index
    } else if trimmed == "print.html" {
        HtmlBridgeMode::Print
    } else {
        HtmlBridgeMode::None
    };
    serve_from_root(&root, &rel_path, mode).await
}

async fn serve_font_file(
    State(state): State<ServerState>,
    AxumPath((token, rel_path)): AxumPath<(String, String)>,
) -> Response {
    if token != state.session_token {
        return forbidden();
    }
    serve_from_root(&state.fonts_dir, &rel_path, HtmlBridgeMode::None).await
}

fn forbidden() -> Response {
    (StatusCode::FORBIDDEN, "Forbidden").into_response()
}

fn sanitize_relative_path(raw: &str) -> Option<PathBuf> {
    if raw.contains('\0') || raw.contains('\\') {
        return None;
    }
    let mut clean = PathBuf::new();
    for comp in Path::new(raw).components() {
        match comp {
            Component::Normal(seg) => clean.push(seg),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    if clean.as_os_str().is_empty() {
        clean.push("index.html");
    }
    Some(clean)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum HtmlBridgeMode {
    None,
    Index,
    Print,
}

const ORIGIN_BRIDGE_MARKER: &str = "data-oh-origin-bridge";
const ORIGIN_BRIDGE_SCRIPT: &str = r#"<script data-oh-origin-bridge>(function(){try{if(window.__ohOriginBridgeInstalled)return;window.__ohOriginBridgeInstalled=true;var origAdd=window.addEventListener.bind(window);var origRemove=window.removeEventListener.bind(window);window.addEventListener=function(type,listener,options){if(type!=="message"||typeof listener!=="function"){return origAdd(type,listener,options);}var wrapped=listener.__ohMsgWrapped;if(!wrapped){wrapped=function(ev){if(ev&&ev.source===window.parent&&typeof ev.origin==="string"&&ev.origin.indexOf("http://")!==0&&ev.origin.indexOf("https://")!==0){var proxied=new Proxy(ev,{get:function(target,prop){if(prop==="origin")return window.location.origin;var val=target[prop];return typeof val==="function"?val.bind(target):val;}});return listener.call(this,proxied);}return listener.call(this,ev);};listener.__ohMsgWrapped=wrapped;}return origAdd(type,wrapped,options);};window.removeEventListener=function(type,listener,options){if(type==="message"&&listener&&listener.__ohMsgWrapped){return origRemove(type,listener.__ohMsgWrapped,options);}return origRemove(type,listener,options);};var origOpen=window.open?window.open.bind(window):null;window.open=function(url,target,features){try{var resolved=url?new URL(String(url),document.baseURI):null;if(resolved&&resolved.origin===window.location.origin&&/print\.html(?:$|\?)/.test(resolved.pathname)){var prev=document.getElementById("oh-print-preview-overlay");if(prev)prev.remove();var overlay=document.createElement("div");overlay.id="oh-print-preview-overlay";overlay.setAttribute("role","dialog");overlay.setAttribute("aria-modal","true");overlay.style.cssText="position:fixed;inset:0;z-index:999999;background:#e5e7eb;display:flex;";var frame=document.createElement("iframe");frame.id="oh-print-preview-frame";frame.style.cssText="width:100%;height:100%;border:none;flex:1;background:#ffffff;";frame.src=resolved.href;overlay.appendChild(frame);document.body.appendChild(overlay);var isClosed=false;var escHandler=function(ev){if(ev&&ev.key==="Escape")closePreview();};var closePreview=function(){if(isClosed)return;isClosed=true;window.removeEventListener("keydown",escHandler,true);if(overlay.parentNode)overlay.parentNode.removeChild(overlay);};window.addEventListener("keydown",escHandler,true);return new Proxy({},{get:function(_t,prop){if(prop==="closed")return isClosed||!overlay.isConnected;if(prop==="close")return closePreview;if(prop==="addEventListener"){return function(type,fn,opts){if(type==="load")return frame.addEventListener(type,fn,opts);if(frame.contentWindow)return frame.contentWindow.addEventListener(type,fn,opts);};}if(prop==="removeEventListener"){return function(type,fn,opts){if(type==="load")return frame.removeEventListener(type,fn,opts);if(frame.contentWindow)return frame.contentWindow.removeEventListener(type,fn,opts);};}var cw=frame.contentWindow;if(!cw)return undefined;var val=cw[prop];return typeof val==="function"?val.bind(cw):val;}});}}catch(e){console.warn("[open-hwp-bootstrap] print preview bridge failed",e);}return origOpen?origOpen(url,target,features):null;};}catch(e){console.warn("[open-hwp-bootstrap] origin bridge failed",e);}})();</script>"#;

const PRINT_BRIDGE_MARKER: &str = "data-oh-print-bridge";
const PRINT_BRIDGE_SCRIPT: &str = r#"<script data-oh-print-bridge>(function(){try{if(window.__ohPrintBridgeInstalled)return;window.__ohPrintBridgeInstalled=true;var origPrint=window.print?window.print.bind(window):null;window.print=function(){try{if(window.top&&window.top!==window){var styles=Array.prototype.map.call(document.querySelectorAll("style"),function(el){return el.outerHTML;}).join("\n");var pages=Array.prototype.map.call(document.querySelectorAll(".page"),function(el){return el.outerHTML;}).join("\n");if(pages){window.top.postMessage({type:"open-hwp:print-html",title:document.title||"Open HWP",stylesHtml:styles,pagesHtml:pages},"*");return;}}}catch(e){console.warn("[open-hwp-print] forward failed",e);}if(origPrint)origPrint();};}catch(e){console.warn("[open-hwp-print] bridge init failed",e);}})();</script>"#;

const UI_SCALE_MARKER: &str = "data-oh-ui-scale";
const UI_SCALE_STYLE: &str = r#"<style data-oh-ui-scale>:root{--font-size-xs:12px !important;--font-size-sm:13px !important;--font-size-base:14px !important;--font-size-md:15px !important;--font-size-lg:16px !important;--font-size-xl:18px !important;}#icon-toolbar .tb-btn{min-width:54px !important;padding-inline:7px !important;gap:3px !important;}#icon-toolbar .tb-label{font-size:12px !important;line-height:1.25 !important;}#style-bar{font-size:13.5px !important;min-height:36px !important;}#style-bar select,#style-bar input,#style-bar button,#menu-bar,.menu-dropdown,.ctx-menu,.dropdown-menu{font-size:13.5px !important;}</style>"#;

fn inject_after_head(html_bytes: Vec<u8>, marker: &str, script: &str) -> Vec<u8> {
    let Ok(html) = String::from_utf8(html_bytes.clone()) else {
        return html_bytes;
    };
    if html.contains(marker) {
        return html_bytes;
    }
    let lower = html.to_ascii_lowercase();
    let Some(head_start) = lower.find("<head") else {
        return html_bytes;
    };
    let Some(head_end_rel) = lower[head_start..].find('>') else {
        return html_bytes;
    };
    let insert_pos = head_start + head_end_rel + 1;
    let mut out = String::with_capacity(html.len() + script.len() + 2);
    out.push_str(&html[..insert_pos]);
    out.push('\n');
    out.push_str(script);
    out.push_str(&html[insert_pos..]);
    out.into_bytes()
}

fn inject_before_head_close(html_bytes: Vec<u8>, marker: &str, snippet: &str) -> Vec<u8> {
    let Ok(html) = String::from_utf8(html_bytes.clone()) else {
        return html_bytes;
    };
    if html.contains(marker) {
        return html_bytes;
    }
    let lower = html.to_ascii_lowercase();
    let Some(head_close) = lower.find("</head>") else {
        return inject_after_head(html_bytes, marker, snippet);
    };
    let mut out = String::with_capacity(html.len() + snippet.len() + 2);
    out.push_str(&html[..head_close]);
    out.push('\n');
    out.push_str(snippet);
    out.push('\n');
    out.push_str(&html[head_close..]);
    out.into_bytes()
}

fn inject_origin_bridge(html_bytes: Vec<u8>) -> Vec<u8> {
    let with_bridge = inject_after_head(html_bytes, ORIGIN_BRIDGE_MARKER, ORIGIN_BRIDGE_SCRIPT);
    inject_before_head_close(with_bridge, UI_SCALE_MARKER, UI_SCALE_STYLE)
}

fn inject_print_bridge(html_bytes: Vec<u8>) -> Vec<u8> {
    inject_after_head(html_bytes, PRINT_BRIDGE_MARKER, PRINT_BRIDGE_SCRIPT)
}

async fn serve_from_root(root: &Path, raw_rel: &str, bridge_mode: HtmlBridgeMode) -> Response {
    let Some(rel) = sanitize_relative_path(raw_rel) else {
        return forbidden();
    };

    let Ok(canon_root) = tokio::fs::canonicalize(root).await else {
        return (StatusCode::NOT_FOUND, "Root not found").into_response();
    };

    let candidate = canon_root.join(&rel);
    let Ok(canon_file) = tokio::fs::canonicalize(&candidate).await else {
        return (StatusCode::NOT_FOUND, "Not Found").into_response();
    };

    if !canon_file.starts_with(&canon_root) {
        return forbidden();
    }

    let Ok(mut bytes) = tokio::fs::read(&canon_file).await else {
        return (StatusCode::NOT_FOUND, "Not Found").into_response();
    };

    match bridge_mode {
        HtmlBridgeMode::Index => bytes = inject_origin_bridge(bytes),
        HtmlBridgeMode::Print => bytes = inject_print_bridge(bytes),
        HtmlBridgeMode::None => {}
    }

    let mime = mime_for_path(&canon_file);
    let mut res = Response::new(Body::from(bytes));
    *res.status_mut() = StatusCode::OK;
    let headers = res.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(mime).unwrap_or(HeaderValue::from_static("application/octet-stream")),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    res
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") | Some("htm") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("wasm") => "application/wasm",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("ico") => "image/x-icon",
        Some("json") | Some("webmanifest") => "application/json; charset=utf-8",
        Some("txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use tempfile::tempdir;
    use tower::ServiceExt;

    #[tokio::test]
    async fn test_local_server_auth_mime_traversal_and_hot_switch() {
        let tmp = tempdir().unwrap();
        let bundle_v1 = tmp.path().join("bundle_v1");
        let bundle_v2 = tmp.path().join("bundle_v2");
        let fonts = tmp.path().join("fonts");
        std::fs::create_dir_all(&bundle_v1).unwrap();
        std::fs::create_dir_all(&bundle_v2).unwrap();
        std::fs::create_dir_all(&fonts).unwrap();

        std::fs::write(bundle_v1.join("index.html"), b"<html>v1</html>").unwrap();
        std::fs::write(bundle_v1.join("rhwp.wasm"), b"\x00asm\x01\x00\x00\x00").unwrap();
        std::fs::write(bundle_v2.join("index.html"), b"<html>v2</html>").unwrap();
        std::fs::write(fonts.join("fallback-fonts.css"), b"/* css */").unwrap();
        std::fs::write(tmp.path().join("secret.txt"), b"top-secret").unwrap();

        let active_dir = Arc::new(RwLock::new(bundle_v1.clone()));
        let app = build_router(ServerState {
            session_token: "valid-token-123".to_string(),
            active_bundle_dir: active_dir.clone(),
            fonts_dir: fonts.clone(),
        });

        // 1. Invalid token -> 403
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/wrong-token/bundle/index.html")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::FORBIDDEN);

        // 2. Valid token + index.html -> 200 & Cache-Control: no-store
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/valid-token-123/bundle/index.html")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(
            res.headers().get(header::CACHE_CONTROL).unwrap(),
            "no-store"
        );
        let body = res.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(&body[..], b"<html>v1</html>");

        // 3. WASM MIME type check
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/valid-token-123/bundle/rhwp.wasm")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(
            res.headers().get(header::CONTENT_TYPE).unwrap(),
            "application/wasm"
        );

        // 4. Directory traversal blocked -> 403
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/valid-token-123/bundle/../secret.txt")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::FORBIDDEN);

        // 5. Font serving
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/valid-token-123/fonts/fallback-fonts.css")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(
            res.headers().get(header::CONTENT_TYPE).unwrap(),
            "text/css; charset=utf-8"
        );

        // 6. Hot-switch active bundle directory
        {
            let mut guard = active_dir.write().await;
            *guard = bundle_v2.clone();
        }
        let res = app
            .oneshot(
                Request::builder()
                    .uri("/valid-token-123/bundle/")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = res.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(&body[..], b"<html>v2</html>");
    }

    #[test]
    fn test_inject_origin_bridge_only_after_head_and_idempotent() {
        let minimal = b"<html>plain</html>".to_vec();
        assert_eq!(inject_origin_bridge(minimal.clone()), minimal);

        let full = b"<!DOCTYPE html><html><head><script type=\"module\" src=\"./assets/index.js\"></script></head><body></body></html>".to_vec();
        let injected = String::from_utf8(inject_origin_bridge(full)).unwrap();
        let bridge_idx = injected.find(ORIGIN_BRIDGE_MARKER).unwrap();
        let module_idx = injected.find("type=\"module\"").unwrap();
        let scale_idx = injected.find(UI_SCALE_MARKER).unwrap();
        assert!(bridge_idx < module_idx);
        assert!(module_idx < scale_idx);

        // Idempotent when already present
        let second = inject_origin_bridge(injected.as_bytes().to_vec());
        assert_eq!(second, injected.as_bytes());

        // Print surface bridge injected into print.html
        let print_html =
            b"<!doctype html><html><head><title>Print</title></head><body></body></html>".to_vec();
        let print_injected = String::from_utf8(inject_print_bridge(print_html)).unwrap();
        assert!(print_injected.contains(PRINT_BRIDGE_MARKER));
        assert_eq!(
            inject_print_bridge(print_injected.as_bytes().to_vec()),
            print_injected.as_bytes()
        );
    }
}
