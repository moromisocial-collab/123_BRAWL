import { PACKAGE_NAME as CORE } from "@brawl/core";
import { ja } from "./i18n/ja";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("#app が見つかりません");

const title = document.createElement("h1");
title.textContent = ja.title;
const notice = document.createElement("p");
notice.textContent = `${ja.stage0Notice}（${CORE}）`;
app.append(title, notice);
