import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import "@fontsource-variable/figtree";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/600.css";
import "./lib/appearance";
import "./styles.css";
import "./i18n";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Root } from "./Root";

// Nothing may be dropped on the window (the webview would navigate to the file).
for (const type of ["dragover", "drop"] as const) {
  window.addEventListener(type, (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!e.dataTransfer?.types.includes("Files") && target?.closest("input, textarea")) return;
    e.preventDefault();
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
