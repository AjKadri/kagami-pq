import React, { type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

// Two pages, loaded separately: the landing page does not pull in the SDK and its cryptography.
const demo = location.pathname.replace(/\/+$/, "") === "/demo";
const page: Promise<ComponentType> = demo ? import("./App.js").then((m) => m.App) : import("./Landing.js").then((m) => m.Landing);
if (demo) document.title = "KagamiPQ demo: attack a sealed team vault";

void page.then((Page) =>
  createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <Page />
    </React.StrictMode>,
  ),
);
