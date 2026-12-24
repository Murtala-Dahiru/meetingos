/** Puts the whiteboard's fonts where the app serves them. Runs before `npm run dev` and `npm run build`. */
import { cpSync, existsSync, rmSync } from "node:fs";

const from = new URL("../node_modules/@excalidraw/excalidraw/dist/prod/fonts", import.meta.url);
const to = new URL("../public/whiteboard/fonts", import.meta.url);
if (!existsSync(from)) throw new Error("The whiteboard's fonts aren't where they were. Has @excalidraw/excalidraw changed?");
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });
