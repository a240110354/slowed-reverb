// Copies the MP3 encoder's browser build into public/vendor/ so the audio worker
// (public/slowed-reverb.worker.js) can import it by URL in the static export.
import { copyFileSync, mkdirSync } from "node:fs";

mkdirSync("public/vendor", { recursive: true });
copyFileSync(
  "node_modules/@breezystack/lamejs/dist/lamejs.js",
  "public/vendor/lamejs.js",
);
console.log("copied @breezystack/lamejs -> public/vendor/lamejs.js");
