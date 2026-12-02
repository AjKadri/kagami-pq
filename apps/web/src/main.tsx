import React, { type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

// Two pages, loaded separately: the landing page does not pull in the SDK and its cryptography.
const demo = location.pathname.replace(/\/+$/, "") === "/demo";
// /demo is the guided story; /demo?free is every control at once.
const free = demo && new URLSearchParams(location.search).has("free");
const seal = location.pathname.replace(/\/+$/, "") === "/seal";
const page: Promise<ComponentType> = seal
  ? import("./SealNote.js").then((m) => m.SealNote)
  : free
  ? import("./App.js").then((m) => m.App)
  : demo
    ? import("./Story.js").then((m) => m.Story)
    : import("./Landing.js").then((m) => m.Landing);
if (seal) document.title = "KagamiPQ: seal a note to any address";
if (demo) document.title = "KagamiPQ demo: attack a sealed team vault";

void page.then((Page) =>
  createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <Page />
    </React.StrictMode>,
  ),
);
