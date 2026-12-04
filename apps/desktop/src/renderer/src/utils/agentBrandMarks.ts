/**
 * 内置编码 Agent 客户端精细品牌矢量图标库（64×64 SVG Data URL）：
 * - 当未在本机提取到桌面 `.exe` 或 IDE 扩展高清 PNG 时自动兜底，保障 100% 客户端清晰可辨
 * - 零 Node 依赖，供桌面主进程、Vite 开发中间件与 Vue 渲染层共享复用
 */

function toSvgDataUrl(svgBody: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">${svgBody}</svg>`
  )}`;
}

const BUILTIN_BRAND_SVGS: Record<string, string> = {
  "antigravity-plugin": toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#111827"/>
     <ellipse cx="32" cy="36" rx="19" ry="7.5" transform="rotate(-18 32 36)" stroke="#60A5FA" stroke-width="2.4" stroke-opacity="0.72"/>
     <path d="M32 14L46 47H39.8L36.5 39H27.5L24.2 47H18L32 14ZM29.6 33.6H34.4L32 27.2L29.6 33.6Z" fill="#FFFFFF"/>`
  ),
  "gemini-global": toSvgDataUrl(
    `<defs><linearGradient id="gGem" x1="12" y1="12" x2="52" y2="52" gradientUnits="userSpaceOnUse"><stop stop-color="#60A5FA"/><stop offset="1" stop-color="#C084FC"/></linearGradient></defs>
     <rect x="2" y="2" width="60" height="60" rx="14" fill="#1E1B4B"/>
     <path d="M32 11C33.8 23.4 40.6 30.2 53 32C40.6 33.8 33.8 40.6 32 53C30.2 40.6 23.4 33.8 11 32C23.4 30.2 30.2 23.4 32 11Z" fill="url(#gGem)"/>`
  ),
  "deepseek-harness": toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#1D4ED8"/>
     <path d="M16 36C16 26.5 23.5 20 33 20C39.2 20 44.5 22.8 48 27.2C45.2 27.6 43 29.2 42 31.4C45.6 31.8 48.2 34.4 48 38.2C47.7 43.2 41.2 46 33.4 46C23.6 46 16 42.2 16 36Z" fill="#FFFFFF"/>
     <path d="M25 27.5C28.8 25.4 34 25.8 37.2 28.4" stroke="#1D4ED8" stroke-width="2.4" stroke-linecap="round"/>
     <circle cx="38.5" cy="34.5" r="2.2" fill="#1D4ED8"/>`
  ),
  "claude-code": toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#D97757"/>
     <g stroke="#FFFFFF" stroke-width="3.6" stroke-linecap="round">
       <line x1="32" y1="14" x2="32" y2="25"/>
       <line x1="32" y1="39" x2="32" y2="50"/>
       <line x1="14" y1="32" x2="25" y2="32"/>
       <line x1="39" y1="32" x2="50" y2="32"/>
       <line x1="19.3" y1="19.3" x2="27" y2="27"/>
       <line x1="37" y1="37" x2="44.7" y2="44.7"/>
       <line x1="44.7" y1="19.3" x2="37" y2="27"/>
       <line x1="27" y1="37" x2="19.3" y2="44.7"/>
       <line x1="24.5" y1="15.5" x2="28.5" y2="25"/>
       <line x1="35.5" y1="39" x2="39.5" y2="48.5"/>
     </g>`
  ),
  workbuddy: toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#0284C7"/>
     <path d="M16 21L23.5 43L32 25.5L40.5 43L48 21" stroke="#FFFFFF" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
     <circle cx="48" cy="17" r="3.2" fill="#BAE6FD"/>`
  ),
  codebuddy: toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#4F46E5"/>
     <path d="M22 23L25.5 17L30 22H34L38.5 17L42 23" stroke="#FFFFFF" stroke-width="2.6" stroke-linejoin="round"/>
     <path d="M23 27L16.5 34L23 41M41 27L47.5 34L41 41M34 25L30 43" stroke="#FFFFFF" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>`
  ),
  trae: toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#0F172A"/>
     <path d="M16 19H48V26.5H36V46H28V26.5H16V19Z" fill="#10B981"/>
     <rect x="38" y="34" width="10" height="10" rx="2.5" fill="#34D399" fill-opacity="0.85"/>`
  ),
  qoder: toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#6D28D9"/>
     <circle cx="31" cy="31" r="14" stroke="#FFFFFF" stroke-width="4.4"/>
     <path d="M35 35L47 47" stroke="#FFFFFF" stroke-width="4.6" stroke-linecap="round"/>`
  ),
  codearts: toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#CF0A2C"/>
     <path d="M32 14L47 22.8V41.2L32 50L17 41.2V22.8L32 14Z" stroke="#FFFFFF" stroke-width="3.2" stroke-linejoin="round"/>
     <path d="M26 27L21.5 32L26 37M38 27L42.5 32L38 37" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`
  ),
  cline: toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#1E293B"/>
     <rect x="14" y="21" width="36" height="22" rx="9" stroke="#38BDF8" stroke-width="3.2"/>
     <circle cx="25.5" cy="32" r="3.4" fill="#38BDF8"/>
     <circle cx="38.5" cy="32" r="3.4" fill="#38BDF8"/>
     <line x1="32" y1="14" x2="32" y2="21" stroke="#38BDF8" stroke-width="3" stroke-linecap="round"/>`
  ),
  "roo-code": toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#312E81"/>
     <path d="M18 42L27 21L33 28L41 18L46 31L36 42H18Z" stroke="#F59E0B" stroke-width="3.2" stroke-linejoin="round"/>
     <circle cx="39" cy="25" r="2.2" fill="#FFFFFF"/>`
  ),
  copilot: toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#161B22"/>
     <path d="M15 30C15 22.5 22 18 32 18C42 18 49 22.5 49 30V37C49 41.4 44.5 44 39.5 44C36 44 33.8 41.8 32 39C30.2 41.8 28 44 24.5 44C19.5 44 15 41.4 15 37V30Z" stroke="#FFFFFF" stroke-width="3.2"/>
     <circle cx="24" cy="33" r="3" fill="#60A5FA"/>
     <circle cx="40" cy="33" r="3" fill="#60A5FA"/>`
  ),
  codex: toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#0F172A"/>
     <path d="M32 14L46.7 22.5V39.5L32 48L17.3 39.5V22.5L32 14Z" stroke="#10A37F" stroke-width="3.2" stroke-linejoin="round"/>
     <circle cx="32" cy="31" r="6" stroke="#10A37F" stroke-width="3"/>`
  ),
  windsurf: toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#082F49"/>
     <path d="M16 25C22 20 28 20 32 25C36 30 42 30 48 25" stroke="#22D3EE" stroke-width="3.6" stroke-linecap="round"/>
     <path d="M16 34C22 29 28 29 32 34C36 39 42 39 48 34" stroke="#06B6D4" stroke-width="3.6" stroke-linecap="round"/>
     <path d="M16 43C22 38 28 38 32 43C36 48 42 48 48 43" stroke="#67E8F9" stroke-width="3.6" stroke-linecap="round"/>`
  ),
  opencode: toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#18181B"/>
     <path d="M18 22L29 32L18 42" stroke="#FFFFFF" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
     <line x1="33" y1="42" x2="47" y2="42" stroke="#A1A1AA" stroke-width="4.2" stroke-linecap="round"/>`
  ),
  cursor: toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="#111318"/>
     <path d="M32 13L48 22.2V41.8L32 51L16 41.8V22.2L32 13Z" stroke="#FFFFFF" stroke-width="2.8" stroke-linejoin="round"/>
     <path d="M32 13V32L48 22.2M32 32L16 22.2" stroke="#94A3B8" stroke-width="2.4" stroke-linejoin="round"/>
     <path d="M32 32V51" stroke="#FFFFFF" stroke-width="2.8" stroke-linecap="round"/>`
  )
};

const MONOGRAM_PALETTE = ["#334155", "#3730A3", "#0F766E", "#1D4ED8", "#6D28D9", "#B45309"];

function pickPalette(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return MONOGRAM_PALETTE[hash % MONOGRAM_PALETTE.length];
}

function pickMonogram(name: string): string {
  const clean = name.replace(/（自动发现）/g, "").trim();
  const letters = clean.match(/[A-Za-z0-9]+/g);
  if (letters && letters.length > 0) {
    if (letters.length >= 2) {
      return `${letters[0][0]}${letters[1][0]}`.toUpperCase();
    }
    return letters[0].slice(0, 2).toUpperCase();
  }
  return (clean[0] || "A").toUpperCase();
}

/**
 * 获取内置或自动发现 Agent 的 64×64 矢量品牌 SVG Data URL。
 */
export function getBuiltinAgentIconDataUrl(agentId: string, name = ""): string {
  if (BUILTIN_BRAND_SVGS[agentId]) {
    return BUILTIN_BRAND_SVGS[agentId];
  }
  const bg = pickPalette(agentId || name);
  const text = pickMonogram(name || agentId);
  const safeText = text.replace(/[<>&"']/g, "");
  return toSvgDataUrl(
    `<rect x="2" y="2" width="60" height="60" rx="14" fill="${bg}"/>
     <text x="32" y="39" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="700" fill="#FFFFFF">${safeText}</text>`
  );
}
