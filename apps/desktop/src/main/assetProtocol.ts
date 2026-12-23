/**
 * Electron 自定义只读原件协议 `myvibe-asset://` 注册与安全流响应构造：
 * - 仅允许按已入库 `assetId`、相对图片路径或受控画像附件文件名读取原件流
 * - 显式写入准确 MIME 与 `X-Content-Type-Options: nosniff`，对 SVG 额外附加零脚本 CSP
 */
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { protocol } from "electron";
import {
  getQuizAssetPath,
  getVaultAssetPath,
  getVaultRelativeImageAsset,
  resolvePersonaAttachmentFile
} from "@myvibe/core";

/** 必须在 `app.whenReady()` 前调用，使内嵌 PDF 阅读器与图片流式加载具备安全协议权限 */
export function registerAssetSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: "myvibe-asset",
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true
      }
    }
  ]);
}

/** 将本地文件包装为受控流式 Response（含安全响应头与 SVG 脚本隔离） */
export function buildControlledAssetResponse(
  resolvedPath: string,
  mimeType: string,
  ext: string,
  cacheControl?: string
): Response {
  const stat = fs.statSync(resolvedPath);
  const webStream = Readable.toWeb(fs.createReadStream(resolvedPath)) as ReadableStream;
  const headers: Record<string, string> = {
    "Content-Type": mimeType,
    "Content-Length": String(stat.size),
    "X-Content-Type-Options": "nosniff"
  };
  if (cacheControl) headers["Cache-Control"] = cacheControl;
  if (ext === ".svg") {
    headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'";
  }
  return new Response(webStream, { status: 200, headers });
}

/** 注册 `myvibe-asset://` 协议处理器（需在 `app.whenReady()` 之后调用） */
export function registerAssetProtocol(root: string): void {
  protocol.handle("myvibe-asset", (request) => {
    try {
      const parsed = new URL(request.url);
      if (parsed.hostname === "persona-attachment") {
        const name = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
        const att = resolvePersonaAttachmentFile(root, name);
        if (!att.exists) {
          return new Response("Persona attachment missing", { status: 404 });
        }
        return buildControlledAssetResponse(
          att.resolvedPath,
          att.mimeType,
          path.extname(att.resolvedPath).toLowerCase(),
          "private, max-age=86400"
        );
      }

      if (parsed.hostname === "quiz-asset") {
        const rel = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
        const info = getQuizAssetPath(root, rel);
        if (!info.exists) return new Response("Quiz asset missing", { status: 404 });
        return buildControlledAssetResponse(info.resolvedPath, info.mimeType, info.ext, "private, max-age=86400");
      }

      if (parsed.hostname === "vault-rel") {
        const assetId = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
        const rel = parsed.searchParams.get("rel") || "";
        if (!assetId || !rel) return new Response("Missing relative asset params", { status: 400 });
        const relInfo = getVaultRelativeImageAsset(root, assetId, rel);
        if (!relInfo.exists) {
          return new Response("Relative image asset missing", { status: 404 });
        }
        return buildControlledAssetResponse(relInfo.resolvedPath, relInfo.mimeType, relInfo.ext);
      }

      const id = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
      if (!id) return new Response("Missing asset ID", { status: 400 });
      const info = getVaultAssetPath(root, id);
      if (!info.exists) {
        return new Response("Asset file missing", { status: 404 });
      }
      return buildControlledAssetResponse(info.resolvedPath, info.mimeType, info.ext);
    } catch {
      return new Response("Asset lookup failed", { status: 404 });
    }
  });
}
