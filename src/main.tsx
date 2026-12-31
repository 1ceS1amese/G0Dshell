import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { themeRegistry } from "./theme";
import { tokyoNight } from "./theme/tokyo-night";

// Synchronously apply the built-in Tokyo Night tokens before the first React
// render. tokens.css already carries identical :root defaults, so the very
// first paint is correct even before this line executes (zero flicker).
themeRegistry.applyTheme(tokyoNight.id);

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
