// Runtime configuration. The Docker entrypoint rewrites this file on startup from
// the CAMERA_STREAM_URL environment variable. An empty URL means the browser's own
// camera is used via getUserMedia.
window.__UPRIGHT_CONFIG__ = window.__UPRIGHT_CONFIG__ || {};
