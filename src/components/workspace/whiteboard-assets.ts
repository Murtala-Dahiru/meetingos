/**
 * The whiteboard's fonts come from this app (public/whiteboard, copied there by
 * scripts/copy-whiteboard-fonts.mjs). Excalidraw would otherwise ask a public
 * CDN, which then learns who is in a meeting. Has to be imported before it.
 */
if (typeof window !== "undefined") (window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = "/whiteboard/";

export {};
