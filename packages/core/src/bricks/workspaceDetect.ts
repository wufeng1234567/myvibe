/**
 * 工作区技术栈与工程端层无依赖探测叶子模块：
 * 仅依赖 `node:fs`、`node:path` 与纯类型 `schemas`，不反向引用任何存储或画像模块，
 * 用于彻底消除 `bricks/recall` 与 `persona/*` 之间的运行期 ESM 环路。
 */
import fs from "node:fs";
import path from "node:path";
import type { NoteDomain } from "../schemas/index.js";

/** 探测工作区所属项目名、工程端层倾向与技术栈信号，作为精排上下文加权/跨专项防串台依据 */
export function detectWorkspaceContext(cwd?: string): {
  projectName?: string;
  domains: NoteDomain[];
  stack: string[];
} {
  if (!cwd || typeof cwd !== "string") {
    return { domains: [], stack: [] };
  }
  const signals = new Set<string>();
  const domainSet = new Set<NoteDomain>();
  const resolved = path.resolve(cwd);
  const baseName = path.basename(resolved).trim().toLowerCase();
  const projectName = baseName && baseName !== path.parse(resolved).root.toLowerCase() ? baseName : undefined;

  const exists = (rel: string) => {
    try {
      return fs.existsSync(path.join(cwd, rel));
    } catch {
      return false;
    }
  };

  let hasUiFramework = false;
  let hasServerFramework = false;

  if (exists("pages.json") || exists("manifest.json")) {
    signals.add("uniapp");
    signals.add("微信小程序");
    domainSet.add("mobile");
  }
  if (exists("project.config.json")) {
    signals.add("微信小程序");
    domainSet.add("mobile");
  }
  if (exists("pubspec.yaml")) {
    signals.add("flutter");
    domainSet.add("mobile");
  }
  if (exists("pom.xml") || exists("build.gradle") || exists("go.mod")) {
    hasServerFramework = true;
  }

  try {
    const pkgPath = path.join(cwd, "package.json");
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      const depNames = Object.keys(deps);
      const hasDep = (name: string) => Object.prototype.hasOwnProperty.call(deps, name);

      if (hasDep("@dcloudio/uni-app")) {
        signals.add("uniapp");
        signals.add("微信小程序");
        domainSet.add("mobile");
      }
      if (hasDep("electron")) {
        signals.add("electron");
        domainSet.add("desktop");
      }
      if (hasDep("vue") || hasDep("nuxt") || hasDep("element-plus") || hasDep("ant-design-vue")) {
        signals.add("vue");
        signals.add("vue-ui");
        hasUiFramework = true;
      }
      if (hasDep("react") || hasDep("next")) {
        signals.add("react");
        signals.add("react-ui");
        hasUiFramework = true;
      }
      if (hasDep("tailwindcss")) signals.add("tailwind");
      if (hasDep("typescript") || depNames.some((d) => d.startsWith("@types/"))) signals.add("typescript");
      if (hasDep("express") || hasDep("fastify") || hasDep("koa") || hasDep("@nestjs/core")) {
        signals.add("node-backend");
        hasServerFramework = true;
      }
    }
  } catch {
    // 忽略损坏或格式非法的 package.json
  }

  try {
    for (const pyFile of ["requirements.txt", "pyproject.toml"]) {
      const full = path.join(cwd, pyFile);
      if (!fs.existsSync(full)) continue;
      const text = fs.readFileSync(full, "utf8").toLowerCase();
      if (text.includes("sqlalchemy") || text.includes("pymysql") || text.includes("alembic")) {
        signals.add("python");
        signals.add("database");
        signals.add("mysql");
        hasServerFramework = true;
      }
      if (text.includes("fastapi") || text.includes("flask") || text.includes("django")) {
        signals.add("python");
        hasServerFramework = true;
      }
    }
  } catch {
    // 忽略读取异常
  }

  if (hasUiFramework && hasServerFramework) {
    domainSet.add("fullstack");
    domainSet.add("frontend");
    domainSet.add("backend");
  } else if (hasUiFramework) {
    domainSet.add("frontend");
  } else if (hasServerFramework) {
    domainSet.add("backend");
  }

  return {
    ...(projectName ? { projectName } : {}),
    domains: [...domainSet],
    stack: [...signals]
  };
}

/** 识别并探测当前工作区目录的技术栈信号，仅作为平分/接近场景的轻量加权依据 */
export function detectWorkspaceStack(cwd?: string): string[] {
  return detectWorkspaceContext(cwd).stack;
}
