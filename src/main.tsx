import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./globals.css";
import { startEmbedAutoHeight } from "./embed";

const root = document.getElementById("root")!;
startEmbedAutoHeight(root);

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
