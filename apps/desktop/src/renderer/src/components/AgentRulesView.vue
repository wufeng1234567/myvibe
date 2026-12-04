<template>
  <div
    class="split-pane"
    :class="{ 'has-detail': Boolean(activeMeta), 'is-immersive': immersive }"
  >
    <!-- 左侧：本机 AI 客户端与项目规则清单 -->
    <aside class="list-pane">
      <div class="list-toolbar">
        <div class="scope-switch" role="tablist" aria-label="规则范围">
          <button
            type="button"
            role="tab"
            class="scope-tab"
            :class="{ 'is-active': scopeMode === 'global' }"
            :aria-selected="scopeMode === 'global'"
            data-tip="管理各 AI 客户端全局规则"
            @click="switchScope('global')"
          >
            全局规则
          </button>
          <button
            type="button"
            role="tab"
            class="scope-tab"
            :class="{ 'is-active': scopeMode === 'project' }"
            :aria-selected="scopeMode === 'project'"
            data-tip="管理本地 Git 项目规则文件"
            @click="switchScope('project')"
          >
            项目规则
          </button>
        </div>

        <div v-if="scopeMode === 'project'" ref="repoPopoverWrapRef" class="project-selector-anchor">
          <button
            type="button"
            class="project-selector-btn"
            :class="{ 'is-open': repoPopoverOpen }"
            data-tip="切换本地 Git 项目仓库"
            @click="toggleRepoPopover"
          >
            <LineIcon name="folder" :size="14" class="project-selector-icon" />
            <div class="project-selector-text">
              <span class="project-selector-name">{{ selectedRepo?.name || '选择本地项目' }}</span>
              <span class="project-selector-path">
                {{ selectedRepo ? formatCompactPath(selectedRepo.path) : '点击选择本地仓库' }}
              </span>
            </div>
            <LineIcon name="chevron-down" :size="13" class="project-selector-chevron" />
          </button>

          <div v-if="repoPopoverOpen" class="project-repo-popover">
            <div class="project-repo-scroll">
              <div class="project-repo-sticky">
                <input
                  ref="repoFilterInputRef"
                  v-model="repoFilterQuery"
                  class="project-repo-filter"
                  placeholder="筛选本地仓库…"
                  @keydown.stop
                />
              </div>
              <template v-if="filteredLocalRepos.length > 0">
                <button
                  v-for="repo in filteredLocalRepos"
                  :key="repo.path"
                  type="button"
                  class="project-repo-item"
                  :class="{ 'is-selected': repo.path === selectedRepoPath }"
                  @click="selectRepo(repo.path)"
                >
                  <LineIcon name="folder" :size="13" />
                  <span class="project-repo-item-name" :title="repo.name">{{ repo.name }}</span>
                  <span class="project-repo-item-path" :title="repo.path">
                    {{ formatCompactPath(repo.path) }}
                  </span>
                </button>
              </template>
              <div v-else class="project-repo-empty">
                {{ repoFilterQuery.trim() ? '无匹配仓库' : '未发现本地 Git 仓库' }}
              </div>
            </div>
            <div class="project-repo-foot">
              <button type="button" class="project-repo-other" @click="pickOtherRepoFolder">
                <LineIcon name="folder-open" :size="13" />
                <span>选择其他文件夹…</span>
              </button>
            </div>
          </div>
        </div>

        <div class="search-row">
          <div class="search-box">
            <span class="search-icon"><LineIcon name="search" :size="14" /></span>
            <input
              :value="query"
              class="input"
              :placeholder="scopeMode === 'global' ? '搜索客户端、文件名或路径...' : '搜索规则文件名或适用客户端...'"
              @compositionstart="isComposing = true"
              @compositionend="onCompositionEnd(($event.target as HTMLInputElement).value)"
              @input="onQueryInput(($event.target as HTMLInputElement).value)"
            />
          </div>
          <button
            type="button"
            class="btn btn-icon-only"
            :disabled="scanning"
            :data-tip="scopeMode === 'global' ? '重新扫描本机安装的客户端' : '刷新项目与规则文件状态'"
            @click="refreshCurrentScope"
          >
            <LineIcon name="refresh" :size="15" :class="{ 'is-spinning': scanning }" />
          </button>
        </div>

        <div v-if="scopeMode === 'global'" class="chips">
          <button
            type="button"
            class="chip"
            :class="{ active: filterMode === 'installed' }"
            data-tip="仅显示本机已安装或已有规则文件的客户端"
            @click="filterMode = 'installed'"
          >
            已安装{{ listLoading && entries.length === 0 ? '' : ` (${installedCount})` }}
          </button>
          <button
            type="button"
            class="chip"
            :class="{ active: filterMode === 'configured' }"
            data-tip="仅显示已有实际规则内容的客户端"
            @click="filterMode = 'configured'"
          >
            已有规则{{ listLoading && entries.length === 0 ? '' : ` (${configuredCount})` }}
          </button>
          <button
            type="button"
            class="chip"
            :class="{ active: filterMode === 'synced' }"
            data-tip="仅显示已开启常驻画像热同步的客户端"
            @click="filterMode = 'synced'"
          >
            已同步{{ listLoading && entries.length === 0 ? '' : ` (${syncedCount})` }}
          </button>
          <button
            type="button"
            class="chip"
            :class="{ active: filterMode === 'all' }"
            data-tip="查看全部内置与自动发现客户端"
            @click="filterMode = 'all'"
          >
            全部{{ listLoading && entries.length === 0 ? '' : ` (${sortedEntries.length})` }}
          </button>
        </div>
      </div>

      <div class="list-scroll">
        <template v-if="scopeMode === 'global'">
          <template v-if="listLoading && entries.length === 0">
            <div
              v-for="n in 7"
              :key="`sk-${n}`"
              class="item-card agent-list-card agent-skeleton-card"
              aria-hidden="true"
            >
              <div class="agent-card-row">
                <div class="mv-sk mv-sk-icon" />
                <div class="agent-card-body">
                  <div class="agent-card-top">
                    <div class="mv-sk mv-sk-title" :style="{ width: n % 2 === 0 ? '48%' : '62%' }" />
                    <div class="mv-sk mv-sk-pill" />
                  </div>
                  <div class="mv-sk mv-sk-path" :style="{ width: n % 3 === 0 ? '82%' : '70%' }" />
                </div>
              </div>
            </div>
          </template>
          <div v-else-if="filteredEntries.length === 0" class="empty-state">
            <div class="empty-icon-well"><LineIcon name="terminal" :size="22" /></div>
            <div>{{ query.trim() ? '暂无匹配的客户端或规则路径' : '当前筛选下暂无客户端' }}</div>
          </div>
          <div
            v-else
            v-for="entry in filteredEntries"
            :id="`agent-card-${entry.id}`"
            :key="entry.id"
            role="button"
            tabindex="0"
            class="item-card agent-list-card"
            :class="{ selected: selectedId === entry.id }"
            @click="selectAgent(entry.id, { record: true })"
            @keydown.enter.prevent="selectAgent(entry.id, { record: true })"
          >
            <div class="agent-card-row">
              <div class="agent-icon-frame">
                <img :src="resolveIcon(entry)" :alt="entry.name" class="agent-icon-img" />
              </div>
              <div class="agent-card-body">
                <div class="agent-card-top">
                  <span class="agent-card-name" :title="entry.name">{{ entry.name }}</span>
                  <span class="badge persona-agent-status" :class="statusClass(entry)">
                    {{ statusLabel(entry) }}
                  </span>
                </div>
                <div class="agent-card-path" :title="entry.filePath">
                  {{ formatCompactPath(entry.filePath) }}
                </div>
              </div>
            </div>
          </div>
        </template>

        <template v-else>
          <template v-if="projectListLoading && projectEntries.length === 0">
            <div
              v-for="n in 4"
              :key="`psk-${n}`"
              class="item-card agent-list-card agent-skeleton-card"
              aria-hidden="true"
            >
              <div class="agent-card-row">
                <div class="mv-sk mv-sk-icon" />
                <div class="agent-card-body">
                  <div class="agent-card-top">
                    <div class="mv-sk mv-sk-title" :style="{ width: n % 2 === 0 ? '44%' : '56%' }" />
                    <div class="mv-sk mv-sk-pill" />
                  </div>
                  <div class="mv-sk mv-sk-path" style="width: 78%" />
                </div>
              </div>
            </div>
          </template>
          <div v-else-if="!selectedRepoPath" class="empty-state">
            <div class="empty-icon-well"><LineIcon name="folder" :size="22" /></div>
            <div>请先选择本地项目</div>
          </div>
          <div v-else-if="filteredProjectEntries.length === 0" class="empty-state">
            <div class="empty-icon-well"><LineIcon name="file-text" :size="22" /></div>
            <div>暂无匹配的项目规则文件</div>
          </div>
          <div
            v-else
            v-for="entry in filteredProjectEntries"
            :id="`project-card-${entry.fileKey}`"
            :key="entry.fileKey"
            role="button"
            tabindex="0"
            class="item-card agent-list-card"
            :class="{ selected: selectedProjectFileKey === entry.fileKey }"
            @click="selectProjectFile(entry.fileKey, true)"
            @keydown.enter.prevent="selectProjectFile(entry.fileKey, true)"
          >
            <div class="agent-card-row">
              <div class="agent-icon-frame">
                <img :src="resolveProjectIcon(entry.fileKey)" :alt="entry.fileKey" class="agent-icon-img" />
              </div>
              <div class="agent-card-body">
                <div class="agent-card-top">
                  <span class="agent-card-name" :title="entry.fileKey">{{ entry.fileKey }}</span>
                  <span class="badge persona-agent-status" :class="projectStatusClass(entry)">
                    {{ projectStatusLabel(entry) }}
                  </span>
                </div>
                <div class="project-card-hint">{{ entry.clientHint }}</div>
                <div class="agent-card-path" :title="entry.filePath">
                  {{ formatCompactPath(entry.filePath) }}
                </div>
              </div>
            </div>
          </div>
        </template>
      </div>
    </aside>

    <PaneResizer
      storage-key="myvibe:pane-width:agents"
      :default-width="332"
      :min-width="250"
      :max-width="600"
    />

    <!-- 右侧：全高 Markdown 预览、原文查看与直编区 -->
    <section class="detail-pane">
      <template v-if="activeMeta">
        <div class="detail-header">
          <div class="detail-header-left">
            <button type="button" class="btn btn-sm mobile-back-btn" @click="clearSelection">
              <LineIcon name="arrow-left" :size="14" />
              <span>返回</span>
            </button>
            <div class="agent-detail-icon-frame">
              <img
                :src="activeMeta.iconSrc"
                :alt="activeMeta.title"
                class="agent-detail-icon-img"
              />
            </div>
            <div class="detail-header-main">
              <div class="detail-title">
                <span>{{ activeMeta.title }}</span>
                <span
                  v-if="activeMeta.badges.length > 0"
                  class="badge"
                >
                  {{ activeMeta.badges.join(' · ') }}
                </span>
              </div>
              <div class="detail-sub">{{ activeMeta.subtitle }}</div>
            </div>
          </div>

          <div class="detail-header-actions">
            <template v-if="editing">
              <button type="button" class="btn btn-sm" @click="cancelEdit">取消</button>
              <button
                type="button"
                class="btn btn-sm btn-primary"
                :disabled="saving"
                data-tip="保存到磁盘 (Ctrl+S)"
                @click="saveRule"
              >
                <LineIcon name="check" :size="13" />
                <span>{{ saving ? '保存中…' : '保存' }}</span>
              </button>
            </template>
            <template v-else>
              <div
                v-if="activeMeta.editable && activeMeta.fileExists && content.trim()"
                class="chips"
                style="margin-top: 0"
              >
                <button
                  type="button"
                  class="view-switch-inline"
                  :class="{ 'is-active': viewMode === 'rendered' }"
                  @click="viewMode = 'rendered'"
                >
                  预览
                </button>
                <button
                  type="button"
                  class="view-switch-inline"
                  :class="{ 'is-active': viewMode === 'raw' }"
                  @click="viewMode = 'raw'"
                >
                  原文
                </button>
              </div>
              <div v-if="backups.length > 0" ref="historyWrapRef" class="history-anchor">
                <button
                  type="button"
                  class="btn btn-sm"
                  :class="{ 'is-history-open': historyPopoverOpen }"
                  data-tip="查看或一键恢复历史自动备份"
                  @click="historyPopoverOpen = !historyPopoverOpen"
                >
                  <LineIcon name="history" :size="13" />
                  <span>历史 ({{ backups.length }})</span>
                </button>

                <div v-if="historyPopoverOpen" class="history-popover">
                  <div v-for="bk in backups" :key="bk.backupId" class="history-item">
                    <div class="history-item-main">
                      <div class="history-item-meta">
                        <span class="history-time">{{ formatBackupTime(bk.createdAt) }}</span>
                        <span class="history-reason" :class="`is-${bk.reason}`">
                          {{ backupReasonLabel(bk.reason) }}
                        </span>
                        <span class="history-size">{{ formatFileSize(bk.sizeBytes) }}</span>
                      </div>
                      <div class="history-snippet" :title="bk.previewSnippet">
                        {{ bk.previewSnippet || '(空内容)' }}
                      </div>
                    </div>
                    <div class="history-item-actions">
                      <button
                        type="button"
                        class="history-restore-btn"
                        :disabled="diffLoading || restoringBackupId === bk.backupId"
                        data-tip="对比当前内容与该快照的差异"
                        @click="openBackupDiff(bk)"
                      >
                        对比
                      </button>
                      <button
                        type="button"
                        class="history-restore-btn"
                        :disabled="restoringBackupId === bk.backupId"
                        @click="restoreBackup(bk.backupId)"
                      >
                        {{ restoringBackupId === bk.backupId ? '恢复中' : '恢复' }}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              <button
                v-if="activeMeta.editable && activeMeta.fileExists && content.trim()"
                type="button"
                class="btn btn-sm"
                data-tip="复制当前规则全文"
                @click="copyRuleContent"
              >
                <LineIcon :name="copiedContent ? 'check' : 'clipboard'" :size="13" />
                <span>{{ copiedContent ? '已复制' : '复制内容' }}</span>
              </button>
              <button
                v-if="activeMeta.syncSupported"
                type="button"
                class="btn btn-sm"
                :class="{ 'is-sync-active': activeMeta.syncEnabled }"
                :disabled="togglingSync"
                data-tip="自动将常驻画像热同步至该文件，保留原有内容"
                @click="toggleSync()"
              >
                <LineIcon v-if="activeMeta.syncEnabled" name="check" :size="13" />
                <span>{{ activeMeta.syncEnabled ? '已同步画像' : '同步画像' }}</span>
              </button>
              <button
                v-if="activeMeta.syncSupported"
                type="button"
                class="btn btn-sm"
                :class="{ 'is-history-open': diffOverlay?.mode === 'sync' }"
                :disabled="diffLoading || togglingSync"
                data-tip="对比同步画像前后的文件内容差异"
                @click="openSyncPreview"
              >
                <LineIcon name="eye" :size="13" />
                <span>变更预览</span>
              </button>
              <button
                v-if="activeMeta.editable"
                type="button"
                class="btn btn-sm btn-primary"
                @click="startEdit"
              >
                <LineIcon name="edit" :size="13" />
                <span>{{ activeMeta.fileExists ? '编辑' : '创建并编辑' }}</span>
              </button>
              <button
                type="button"
                class="btn btn-sm btn-icon-only"
                data-tip="全屏阅读 / 退出全屏 (Esc)"
                @click="immersive = !immersive"
              >
                <LineIcon :name="immersive ? 'minimize' : 'maximize'" :size="14" />
              </button>
            </template>
          </div>
        </div>

        <!-- 独立文件路径条：完整展示路径与快捷操作，避免与标题栏按钮挤占 -->
        <div class="agent-path-bar">
          <div class="agent-path-main">
            <LineIcon name="file-code" :size="13" class="agent-path-icon" />
            <code class="agent-path-text" :title="activeMeta.filePath">{{ activeMeta.filePath }}</code>
            <span v-if="activeMeta.fileExists && activeMeta.editable" class="agent-path-meta">
              {{ contentLineCount }} 行 · {{ formatFileSize(activeMeta.sizeBytes) }}
            </span>
          </div>
          <div class="agent-path-actions">
            <button
              type="button"
              class="agent-path-btn"
              data-tip="复制该规则文件完整路径"
              @click="copyPath(activeMeta.filePath)"
            >
              <LineIcon :name="copiedPath ? 'check' : 'clipboard'" :size="12" />
              <span>{{ copiedPath ? '已复制' : '复制路径' }}</span>
            </button>
            <button
              v-if="isElectron"
              type="button"
              class="agent-path-btn"
              data-tip="在资源管理器中定位"
              @click="revealCurrentRule"
            >
              <LineIcon name="folder-open" :size="12" />
              <span>打开目录</span>
            </button>
          </div>
        </div>

        <!-- 正文与编辑器全高舞台 -->
        <div class="agent-stage">
          <div v-if="diffOverlay" class="detail-scroll agent-diff-stage">
            <InlineDiffViewer
              :title="diffOverlay.title"
              :subtitle="diffOverlay.subtitle"
              :before-text="diffOverlay.beforeText"
              :after-text="diffOverlay.afterText"
              before-label="当前磁盘内容"
              :after-label="diffAfterLabel"
              :removed-label="diffRemovedLabel"
              :added-label="diffAddedLabel"
              :full-view-label="diffFullViewLabel"
              max-height="calc(100vh - 340px)"
            >
              <template #actions>
                <button type="button" class="btn btn-sm" :disabled="diffApplying" @click="diffOverlay = null">取消</button>
                <button
                  type="button"
                  class="btn btn-sm btn-primary"
                  :disabled="diffApplying"
                  @click="confirmDiffOverlay"
                >
                  {{ diffApplying ? '处理中…' : diffConfirmLabel }}
                </button>
              </template>
            </InlineDiffViewer>
          </div>

          <div v-else-if="editing" class="agent-editor-wrap">
            <textarea
              ref="editorRef"
              v-model="editBuffer"
              class="textarea agent-editor-textarea"
              spellcheck="false"
              :placeholder="
                scopeMode === 'global'
                  ? '在此编写全局规则（支持 Markdown，按 Ctrl+S 保存）…'
                  : '在此编写项目规则（支持 Markdown，按 Ctrl+S 保存）…'
              "
            />
          </div>

          <div v-else-if="detailLoading" class="detail-scroll" aria-hidden="true">
            <div class="agent-prose-wrap agent-doc-skeleton" :class="{ 'is-wide': immersive }">
              <div class="mv-sk mv-sk-line" style="width: 36%; height: 22px; margin-bottom: 18px" />
              <div class="mv-sk mv-sk-line" style="width: 92%" />
              <div class="mv-sk mv-sk-line" style="width: 86%" />
              <div class="mv-sk mv-sk-line" style="width: 74%" />
              <div class="mv-sk mv-sk-line" style="width: 88%; margin-top: 16px" />
              <div class="mv-sk mv-sk-line" style="width: 54%" />
            </div>
          </div>

          <div v-else-if="!activeMeta.editable" class="detail-scroll">
            <div class="agent-prose-wrap" :class="{ 'is-wide': immersive }">
              <div class="persona-agent-readonly">
                <div class="meta-line" style="margin-top: 0">
                  Cursor 全局规则保存在客户端内部 SQLite（<code class="persona-inline-code">state.vscdb</code>），可在 Cursor Settings → Rules 查看与修改；项目级规则位于仓库目录 <code class="persona-inline-code">.cursor/rules/*.mdc</code>。
                </div>
                <div style="margin-top: 14px">
                  <button type="button" class="btn btn-primary btn-sm" @click="copyL0ForCursor">
                    <LineIcon name="clipboard" :size="13" />
                    <span>复制常驻画像规则</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div v-else-if="!activeMeta.fileExists" class="empty-state">
            <div class="empty-icon-well"><LineIcon name="file-text" :size="22" /></div>
            <div>尚未创建 {{ activeMeta.fileName }}</div>
            <div style="display: flex; align-items: center; gap: 8px; margin-top: 4px">
              <button type="button" class="btn btn-primary btn-sm" @click="startEdit">
                <LineIcon name="edit" :size="13" />
                <span>创建并编辑</span>
              </button>
              <button
                v-if="activeMeta.syncSupported"
                type="button"
                class="btn btn-sm"
                :disabled="togglingSync"
                @click="toggleSync()"
              >
                <span>同步画像自动生成</span>
              </button>
            </div>
          </div>

          <div v-else-if="!content.trim()" class="empty-state">
            <div class="empty-icon-well"><LineIcon name="file-text" :size="22" /></div>
            <div>{{ activeMeta.fileName }} 内容为空</div>
            <div style="display: flex; align-items: center; gap: 8px; margin-top: 4px">
              <button type="button" class="btn btn-primary btn-sm" @click="startEdit">
                <LineIcon name="edit" :size="13" />
                <span>直接编辑</span>
              </button>
              <button
                v-if="activeMeta.syncSupported"
                type="button"
                class="btn btn-sm"
                :disabled="togglingSync"
                @click="toggleSync()"
              >
                <span>{{ activeMeta.syncEnabled ? '刷新画像同步' : '同步画像' }}</span>
              </button>
            </div>
          </div>

          <div
            v-else-if="viewMode === 'rendered' && renderedHtml"
            class="detail-scroll"
          >
            <div class="agent-prose-wrap" :class="{ 'is-wide': immersive }">
              <div class="md-body" v-html="renderedHtml" />
            </div>
          </div>

          <div v-else class="detail-scroll">
            <pre class="agent-raw-viewer">{{ content }}</pre>
          </div>
        </div>
      </template>

      <template v-else-if="scopeMode === 'global' ? listLoading : projectListLoading">
        <div class="detail-header" aria-hidden="true">
          <div class="detail-header-left">
            <div class="mv-sk mv-sk-icon-lg" />
            <div class="detail-header-main">
              <div class="mv-sk mv-sk-title" style="width: 160px; height: 16px" />
              <div class="mv-sk mv-sk-path" style="width: 280px; margin-top: 6px" />
            </div>
          </div>
          <div class="detail-header-actions">
            <div class="mv-sk mv-sk-pill" style="width: 76px; height: 30px; border-radius: 8px" />
            <div class="mv-sk mv-sk-pill" style="width: 68px; height: 30px; border-radius: 8px" />
          </div>
        </div>
        <div class="agent-path-bar" aria-hidden="true">
          <div class="mv-sk mv-sk-path" style="width: 340px; margin-top: 0" />
        </div>
        <div class="detail-scroll" aria-hidden="true">
          <div class="agent-prose-wrap agent-doc-skeleton">
            <div class="mv-sk mv-sk-line" style="width: 34%; height: 22px; margin-bottom: 18px" />
            <div class="mv-sk mv-sk-line" style="width: 90%" />
            <div class="mv-sk mv-sk-line" style="width: 84%" />
            <div class="mv-sk mv-sk-line" style="width: 68%" />
            <div class="mv-sk mv-sk-line" style="width: 82%; margin-top: 16px" />
            <div class="mv-sk mv-sk-line" style="width: 52%" />
          </div>
        </div>
      </template>

      <div v-else class="empty-state">
        <div class="empty-icon-well">
          <LineIcon :name="scopeMode === 'global' ? 'terminal' : 'folder'" :size="22" />
        </div>
        <div>
          {{
            scopeMode === 'global'
              ? '从左侧选择一款 AI 客户端查看或编辑全局规则'
              : selectedRepoPath
                ? '从左侧选择项目规则文件查看或编辑'
                : '从左侧选择本地项目以管理项目规则'
          }}
        </div>
      </div>
    </section>

    <!-- 浏览器模式下的本地项目路径输入弹窗 -->
    <div v-if="webRepoModalOpen" class="modal-mask" @click.self="webRepoModalOpen = false">
      <div class="modal-card web-repo-modal">
        <div class="web-repo-modal-title">选择本地项目目录</div>
        <input
          ref="webRepoInputRef"
          v-model="webRepoPathDraft"
          class="input"
          placeholder="输入项目绝对路径（如 D:\my-project）"
          @keydown.enter.prevent="submitWebRepoPath"
          @keydown.esc.prevent="webRepoModalOpen = false"
        />
        <div class="web-repo-modal-actions">
          <button type="button" class="btn btn-sm" @click="webRepoModalOpen = false">取消</button>
          <button type="button" class="btn btn-sm btn-primary" @click="submitWebRepoPath">确定</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 本机 AI 客户端与项目级规则一级工作台：
 * - 支持「全局规则 | 项目规则」双范围切换与持久化记忆
 * - 支持自动发现本机仓库、在线预览/直编/画像热同步及历史快照一键回滚
 */
import type {
  AgentGlobalRuleEntry,
  AgentRuleBackupEntry,
  DiscoveredGitRepo,
  ProjectAgentRuleEntry,
  ProjectRuleFileKey
} from "@myvibe/core";
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useActiveDomListeners } from "../composables/useActiveDomListeners.js";
import { getBuiltinAgentIconDataUrl } from "../utils/agentBrandMarks.js";
import {
  getCachedAgentContent,
  getCachedAgentEntries,
  setCachedAgentContent,
  sortAgentRuleEntries,
  updateCachedAgentEntry,
  warmAgentRulesStore
} from "../utils/agentRulesStore.js";
import { runWithErrorToast } from "../utils/errorToast.js";
import { formatFileSize } from "../utils/i18nLabels.js";
import { toIpcPlain } from "../utils/ipcPlain.js";
import { renderMarkdown } from "../utils/markdown.js";
import { getUiSessionState, patchUiSessionState } from "../utils/uiSessionStore.js";
import { recordRecentVisit, warmAllProjectRules } from "../utils/workbenchSwrStore.js";
import InlineDiffViewer from "./common/InlineDiffViewer.vue";
import PaneResizer from "./common/PaneResizer.vue";
import LineIcon from "./icons/LineIcon.vue";

const isElectron = window.myvibe.isElectron !== false;

const SCOPE_STORAGE_KEY = "myvibe:agent-rules:scope";
const REPO_STORAGE_KEY = "myvibe:agent-rules:repo";

type ScopeMode = "global" | "project";
type AgentFilterMode = "installed" | "configured" | "synced" | "all";

const VALID_PROJECT_KEYS = new Set<ProjectRuleFileKey>([
  "AGENTS.md",
  "CLAUDE.md",
  ".cursorrules",
  "CODEBUDDY.md"
]);

function isProjectFileKey(val: unknown): val is ProjectRuleFileKey {
  return typeof val === "string" && VALID_PROJECT_KEYS.has(val as ProjectRuleFileKey);
}

const savedAgentsState = getUiSessionState().agents;

function readStoredScope(): ScopeMode {
  if (savedAgentsState?.scopeMode === "global" || savedAgentsState?.scopeMode === "project") {
    return savedAgentsState.scopeMode;
  }
  try {
    return window.localStorage.getItem(SCOPE_STORAGE_KEY) === "project" ? "project" : "global";
  } catch {
    return "global";
  }
}

function readStoredRepoPath(): string {
  if (typeof savedAgentsState?.selectedRepoPath === "string" && savedAgentsState.selectedRepoPath) {
    return savedAgentsState.selectedRepoPath;
  }
  try {
    return window.localStorage.getItem(REPO_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function persistScope(mode: ScopeMode) {
  try {
    window.localStorage.setItem(SCOPE_STORAGE_KEY, mode);
  } catch {
    // 忽略本地存储写入异常
  }
}

function persistRepoPath(repoPath: string) {
  try {
    if (repoPath) {
      window.localStorage.setItem(REPO_STORAGE_KEY, repoPath);
    } else {
      window.localStorage.removeItem(REPO_STORAGE_KEY);
    }
  } catch {
    // 忽略本地存储写入异常
  }
}

const props = defineProps<{
  focusAgentId?: string | null;
  focusSeq?: number;
  focusProjectJump?: { repoPath: string; fileKey: ProjectRuleFileKey; seq: number } | null;
}>();

const emit = defineEmits<{
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "refresh-status"): void;
  (e: "catalog-updated", installedCount: number): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

const scopeMode = ref<ScopeMode>(readStoredScope());

const cachedInitEntries = getCachedAgentEntries();
const sortedInitEntries = sortAgentRuleEntries(cachedInitEntries);
const installedInitPool = sortedInitEntries.filter((e) => e.clientInstalled || e.fileExists);
const defaultInitEntry =
  (props.focusAgentId && cachedInitEntries.find((e) => e.id === props.focusAgentId)) ||
  (savedAgentsState?.selectedId && cachedInitEntries.find((e) => e.id === savedAgentsState.selectedId)) ||
  installedInitPool[0] ||
  sortedInitEntries[0] ||
  null;
const initialSelectedAgentId = props.focusAgentId || defaultInitEntry?.id || savedAgentsState?.selectedId || "";
const initialCachedText = initialSelectedAgentId ? getCachedAgentContent(initialSelectedAgentId) : undefined;

const entries = ref<AgentGlobalRuleEntry[]>(cachedInitEntries);
const selectedId = ref(initialSelectedAgentId);
const content = ref(initialCachedText ?? "");
const editBuffer = ref(initialCachedText ?? "");
const listLoading = ref(cachedInitEntries.length === 0);
const detailLoading = ref(
  Boolean(scopeMode.value === "global" && initialSelectedAgentId && initialCachedText === undefined)
);
const editing = ref(false);
const viewMode = ref<"rendered" | "raw">(savedAgentsState?.viewMode === "raw" ? "raw" : "rendered");
const filterMode = ref<AgentFilterMode>(savedAgentsState?.filterMode || "installed");
const query = ref("");
const isComposing = ref(false);
const immersive = ref(Boolean(savedAgentsState?.immersive));
const scanning = ref(false);
const saving = ref(false);
const togglingSync = ref(false);
const copiedPath = ref(false);
const copiedContent = ref(false);
const editorRef = ref<HTMLTextAreaElement | null>(null);

// 项目规则状态
const localGitRepos = ref<DiscoveredGitRepo[]>([]);
const selectedRepoPath = ref(readStoredRepoPath());
const projectEntries = ref<ProjectAgentRuleEntry[]>([]);
const selectedProjectFileKey = ref<ProjectRuleFileKey | "">(
  isProjectFileKey(savedAgentsState?.selectedProjectFileKey) ? savedAgentsState.selectedProjectFileKey : ""
);

watch(
  [scopeMode, selectedRepoPath, selectedId, selectedProjectFileKey, filterMode, viewMode, immersive],
  ([scope, repo, agentId, fileKey, filter, vMode, imm]) => {
    patchUiSessionState({
      agents: {
        scopeMode: scope,
        selectedRepoPath: repo,
        selectedId: agentId,
        selectedProjectFileKey: fileKey,
        filterMode: filter,
        viewMode: vMode,
        immersive: imm
      }
    });
  }
);
const projectListLoading = ref(false);
const repoPopoverOpen = ref(false);
const repoFilterQuery = ref("");
const repoPopoverWrapRef = ref<HTMLElement | null>(null);
const repoFilterInputRef = ref<HTMLInputElement | null>(null);
const webRepoModalOpen = ref(false);
const webRepoPathDraft = ref("");
const webRepoInputRef = ref<HTMLInputElement | null>(null);

// 历史自动快照状态
const backups = ref<AgentRuleBackupEntry[]>([]);
const historyPopoverOpen = ref(false);
const restoringBackupId = ref("");
const historyWrapRef = ref<HTMLElement | null>(null);

// 规则 Diff 预览（历史快照对比 / 同步画像变更预览）
interface RuleDiffOverlay {
  mode: "backup" | "sync";
  title: string;
  subtitle: string;
  beforeText: string;
  afterText: string;
  backupId?: string;
  syncEnabledNext?: boolean;
}
const diffOverlay = ref<RuleDiffOverlay | null>(null);
const diffLoading = ref(false);
const diffApplying = ref(false);

const diffAfterLabel = computed(() => {
  const o = diffOverlay.value;
  if (!o) return "";
  if (o.mode === "backup") return "历史快照";
  return o.syncEnabledNext === false ? "移除后内容" : "同步后内容";
});

const diffRemovedLabel = computed(() => {
  const o = diffOverlay.value;
  if (!o) return "将被移除";
  if (o.mode === "backup") return "恢复后移除";
  return o.syncEnabledNext === false ? "将被移除" : "将被替换";
});

const diffAddedLabel = computed(() => {
  const o = diffOverlay.value;
  if (!o) return "将被新增";
  if (o.mode === "backup") return "恢复后补回";
  return o.syncEnabledNext === false ? "保留内容" : "将写入新内容";
});

const diffFullViewLabel = computed(() => {
  const o = diffOverlay.value;
  if (!o) return "目标全文";
  if (o.mode === "backup") return "快照全文";
  return o.syncEnabledNext === false ? "移除后全文" : "同步后全文";
});

const diffConfirmLabel = computed(() => {
  const o = diffOverlay.value;
  if (!o) return "";
  if (o.mode === "backup") return "确认恢复此版本";
  return o.syncEnabledNext === false ? "确认移除同步块" : "确认应用同步";
});

let pathCopyTimer: number | undefined;
let contentCopyTimer: number | undefined;
let stopPersonaWatch: (() => void) | undefined;
let backupLoadSeq = 0;

// 与核心层保持一致的展示排序，确保有实际规则内容的客户端优先展示
const sortedEntries = computed(() => sortAgentRuleEntries(entries.value));

const installedCount = computed(
  () => sortedEntries.value.filter((e) => e.clientInstalled || e.fileExists).length
);

const configuredCount = computed(
  () => sortedEntries.value.filter((e) => e.fileExists && (e.sizeBytes > 0 || !e.editable)).length
);

const syncedCount = computed(() => sortedEntries.value.filter((e) => e.syncEnabled).length);

const filteredEntries = computed(() => {
  let pool = sortedEntries.value;
  if (filterMode.value === "installed") {
    const installed = pool.filter((e) => e.clientInstalled || e.fileExists);
    if (installed.length > 0) pool = installed;
  } else if (filterMode.value === "configured") {
    pool = pool.filter((e) => e.fileExists && (e.sizeBytes > 0 || !e.editable));
  } else if (filterMode.value === "synced") {
    pool = pool.filter((e) => e.syncEnabled);
  }

  const q = query.value.trim().toLowerCase();
  if (!q) return pool;
  return pool.filter((e) =>
    `${e.name} ${e.fileName} ${e.filePath} ${e.scopeNote} ${(e.detectedForms || []).join(" ")}`
      .toLowerCase()
      .includes(q)
  );
});

const selectedEntry = computed(
  () => entries.value.find((e) => e.id === selectedId.value) || null
);

const selectedRepo = computed<DiscoveredGitRepo | null>(() => {
  if (!selectedRepoPath.value) return null;
  const hit = localGitRepos.value.find((r) => r.path === selectedRepoPath.value);
  if (hit) return hit;
  const parts = selectedRepoPath.value.replace(/[\\/]+$/, "").split(/[\\/]/);
  return {
    name: parts[parts.length - 1] || selectedRepoPath.value,
    path: selectedRepoPath.value
  };
});

const filteredLocalRepos = computed(() => {
  const q = repoFilterQuery.value.trim().toLowerCase();
  if (!q) return localGitRepos.value;
  return localGitRepos.value.filter((r) => `${r.name} ${r.path}`.toLowerCase().includes(q));
});

const filteredProjectEntries = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return projectEntries.value;
  return projectEntries.value.filter((e) =>
    `${e.fileKey} ${e.fileName} ${e.clientHint} ${e.filePath}`.toLowerCase().includes(q)
  );
});

const selectedProjectEntry = computed(
  () => projectEntries.value.find((e) => e.fileKey === selectedProjectFileKey.value) || null
);

const activeMeta = computed(() => {
  if (scopeMode.value === "global") {
    const entry = selectedEntry.value;
    if (!entry) return null;
    return {
      iconSrc: resolveIcon(entry),
      title: entry.name,
      badges: entry.detectedForms || [],
      subtitle: entry.scopeNote,
      editable: entry.editable,
      fileExists: entry.fileExists,
      syncSupported: entry.syncSupported,
      syncEnabled: entry.syncEnabled,
      hasSyncedBlock: entry.hasSyncedBlock,
      fileName: entry.fileName,
      filePath: entry.filePath,
      sizeBytes: entry.sizeBytes
    };
  }
  const entry = selectedProjectEntry.value;
  if (!entry) return null;
  return {
    iconSrc: resolveProjectIcon(entry.fileKey),
    title: entry.fileKey,
    badges: [] as string[],
    subtitle: entry.clientHint,
    editable: true,
    fileExists: entry.fileExists,
    syncSupported: true,
    syncEnabled: entry.syncEnabled,
    hasSyncedBlock: entry.hasSyncedBlock,
    fileName: entry.fileName,
    filePath: entry.filePath,
    sizeBytes: entry.sizeBytes
  };
});

const contentLineCount = computed(() => {
  if (!content.value) return 0;
  return content.value.split(/\r?\n/).length;
});

// 预览模式下仅临时剥离独立行的 HTML 同步锚点注释，避免 markdown-it(html: false) 将 <!-- ... --> 转义为可见字符
const renderedHtml = computed(() => {
  const cleaned = (content.value || "").replace(/^\s*<!--[\s\S]*?-->\s*$/gm, "").trim();
  if (!cleaned) return "";
  return renderMarkdown(cleaned);
});

function resolveIcon(entry: AgentGlobalRuleEntry): string {
  return entry.iconDataUrl || getBuiltinAgentIconDataUrl(entry.id, entry.name);
}

const PROJECT_ICON_MAP: Record<ProjectRuleFileKey, { id: string; name: string }> = {
  "AGENTS.md": { id: "antigravity-plugin", name: "AGENTS" },
  "CLAUDE.md": { id: "claude-code", name: "Claude" },
  ".cursorrules": { id: "cursor", name: "Cursor" },
  "CODEBUDDY.md": { id: "codebuddy", name: "CodeBuddy" }
};

function resolveProjectIcon(fileKey: ProjectRuleFileKey): string {
  const spec = PROJECT_ICON_MAP[fileKey] || { id: fileKey, name: fileKey };
  return getBuiltinAgentIconDataUrl(spec.id, spec.name);
}

function formatCompactPath(fp: string): string {
  return (fp || "")
    .replace(/^[A-Za-z]:\\Users\\[^\\]+\\/i, "~/")
    .replace(/^\/(?:Users|home)\/[^/]+\//, "~/")
    .replace(/\\/g, "/");
}

function formatBackupTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function backupReasonLabel(reason: AgentRuleBackupEntry["reason"]): string {
  if (reason === "sync") return "同步前";
  if (reason === "restore") return "回滚前";
  return "保存前";
}

function statusLabel(entry: AgentGlobalRuleEntry): string {
  if (entry.syncEnabled) return "已同步";
  if (!entry.editable) return "内置库";
  if (entry.fileExists) return entry.sizeBytes > 0 ? "已配置" : "空文件";
  if (entry.clientInstalled) return "待创建";
  return "未安装";
}

function statusClass(entry: AgentGlobalRuleEntry): string {
  if (entry.syncEnabled) return "is-synced";
  if (entry.fileExists && entry.sizeBytes > 0) return "is-existing";
  if (entry.fileExists) return "is-installed";
  if (entry.clientInstalled) return "is-installed";
  return "is-absent";
}

function projectStatusLabel(entry: ProjectAgentRuleEntry): string {
  if (entry.syncEnabled) return "已同步";
  if (entry.fileExists) return "已配置";
  return "待创建";
}

function projectStatusClass(entry: ProjectAgentRuleEntry): string {
  if (entry.syncEnabled) return "is-synced";
  if (entry.fileExists) return "is-existing";
  return "is-installed";
}

function onQueryInput(val: string) {
  query.value = val;
}

function onCompositionEnd(val: string) {
  isComposing.value = false;
  query.value = val;
}

function clearSelection() {
  if (scopeMode.value === "global") {
    selectedId.value = "";
  } else {
    selectedProjectFileKey.value = "";
  }
  backups.value = [];
  historyPopoverOpen.value = false;
}

async function loadBackups() {
  const seq = ++backupLoadSeq;
  if (scopeMode.value === "global") {
    const entry = selectedEntry.value;
    if (!entry || !entry.editable) {
      backups.value = [];
      return;
    }
    try {
      const list = await window.myvibe.listRuleBackups(toIpcPlain({ agentId: entry.id }));
      if (seq === backupLoadSeq && scopeMode.value === "global" && selectedId.value === entry.id) {
        backups.value = list;
      }
    } catch {
      if (seq === backupLoadSeq) backups.value = [];
    }
    return;
  }

  const repoPath = selectedRepoPath.value;
  const fileKey = selectedProjectFileKey.value;
  if (!repoPath || !fileKey) {
    backups.value = [];
    return;
  }
  try {
    const list = await window.myvibe.listRuleBackups(toIpcPlain({ repoPath, fileKey }));
    if (
      seq === backupLoadSeq &&
      scopeMode.value === "project" &&
      selectedRepoPath.value === repoPath &&
      selectedProjectFileKey.value === fileKey
    ) {
      backups.value = list;
    }
  } catch {
    if (seq === backupLoadSeq) backups.value = [];
  }
}

async function loadEntries(
  preserveSelected = true,
  opts: { refreshIcons?: boolean; silent?: boolean } = {}
) {
  const silent = Boolean(opts.silent);
  const refreshIcons = Boolean(opts.refreshIcons);
  if (!silent && entries.value.length === 0) {
    listLoading.value = true;
  }
  try {
    const list = await runWithErrorToast(notify, () =>
      warmAgentRulesStore({
        forceRefresh: refreshIcons || silent,
        refreshIcons,
        skipPrefetch: true
      })
    );
    if (!list) return;
    entries.value = list;
    emit("catalog-updated", installedCount.value);
    listLoading.value = false;

    const visible = filteredEntries.value.length > 0 ? filteredEntries.value : sortedEntries.value;
    const nextId =
      preserveSelected && selectedId.value && list.some((e) => e.id === selectedId.value)
        ? selectedId.value
        : visible[0]?.id || "";
    if (nextId && scopeMode.value === "global") {
      await selectAgent(nextId, { silent, forceRead: refreshIcons || silent });
    }
  } finally {
    listLoading.value = false;
  }
}

async function loadLocalRepos(autoSelect = true) {
  try {
    const repos = await window.myvibe.listLocalGitRepos();
    localGitRepos.value = repos;
    if (autoSelect && !selectedRepoPath.value && repos.length > 0) {
      selectedRepoPath.value = repos[0].path;
      persistRepoPath(repos[0].path);
    }
  } catch {
    // 忽略自动发现异常
  }
}

async function loadProjectEntries(repoPath: string, preserveSelected = true, silent = false) {
  if (!repoPath) {
    projectEntries.value = [];
    selectedProjectFileKey.value = "";
    backups.value = [];
    return;
  }
  if (!silent && projectEntries.value.length === 0) {
    projectListLoading.value = true;
  }
  try {
    const list = await runWithErrorToast(notify, () => window.myvibe.listProjectRuleFiles(repoPath));
    if (!list) return;
    projectEntries.value = list;
    projectListLoading.value = false;

    const visible =
      filteredProjectEntries.value.length > 0 ? filteredProjectEntries.value : list;
    const nextKey =
      preserveSelected &&
      selectedProjectFileKey.value &&
      list.some((e) => e.fileKey === selectedProjectFileKey.value)
        ? selectedProjectFileKey.value
        : (visible.find((e) => e.fileExists) || visible[0])?.fileKey || "";
    if (nextKey && scopeMode.value === "project") {
      await selectProjectFile(nextKey, false, silent);
    }
  } finally {
    projectListLoading.value = false;
  }
}

async function initProjectScope() {
  const hadSaved = Boolean(selectedRepoPath.value);
  await loadLocalRepos(true);
  if (!selectedRepoPath.value) return;
  try {
    const list = await window.myvibe.listProjectRuleFiles(selectedRepoPath.value);
    projectEntries.value = list;
    const visible =
      filteredProjectEntries.value.length > 0 ? filteredProjectEntries.value : list;
    const nextKey =
      (selectedProjectFileKey.value &&
      list.some((e) => e.fileKey === selectedProjectFileKey.value)
        ? selectedProjectFileKey.value
        : (visible.find((e) => e.fileExists) || visible[0])?.fileKey) || "";
    if (nextKey && scopeMode.value === "project") {
      await selectProjectFile(nextKey);
    }
  } catch (err) {
    if (hadSaved && localGitRepos.value.length > 0 && selectedRepoPath.value !== localGitRepos.value[0].path) {
      selectedRepoPath.value = localGitRepos.value[0].path;
      persistRepoPath(selectedRepoPath.value);
      await loadProjectEntries(selectedRepoPath.value, false);
    } else {
      notify(err instanceof Error ? err.message : String(err), true);
    }
  }
}

async function switchScope(mode: ScopeMode) {
  if (scopeMode.value === mode) return;
  editing.value = false;
  repoPopoverOpen.value = false;
  historyPopoverOpen.value = false;
  backups.value = [];
  scopeMode.value = mode;
  persistScope(mode);

  if (mode === "global") {
    if (entries.value.length === 0) {
      await loadEntries(true);
    } else if (selectedId.value) {
      await selectAgent(selectedId.value);
    } else {
      const visible = filteredEntries.value.length > 0 ? filteredEntries.value : sortedEntries.value;
      if (visible[0]) await selectAgent(visible[0].id);
    }
    return;
  }

  await initProjectScope();
}

async function refreshCurrentScope() {
  if (scanning.value) return;
  scanning.value = true;
  try {
    if (scopeMode.value === "global") {
      await loadEntries(true, { refreshIcons: true });
      notify(`已扫描本机，共检测到 ${installedCount.value} 款 Agent`);
    } else {
      await loadLocalRepos(true);
      if (selectedRepoPath.value) {
        await loadProjectEntries(selectedRepoPath.value, true);
      }
      notify("已刷新项目规则状态");
    }
  } finally {
    scanning.value = false;
  }
}

async function toggleRepoPopover() {
  const next = !repoPopoverOpen.value;
  repoPopoverOpen.value = next;
  if (next) {
    repoFilterQuery.value = "";
    void loadLocalRepos(false);
    await nextTick();
    repoFilterInputRef.value?.focus();
  }
}

async function selectRepo(repoPath: string) {
  repoPopoverOpen.value = false;
  editing.value = false;
  historyPopoverOpen.value = false;
  selectedRepoPath.value = repoPath;
  persistRepoPath(repoPath);
  projectEntries.value = [];
  selectedProjectFileKey.value = "";
  content.value = "";
  editBuffer.value = "";
  backups.value = [];
  await loadProjectEntries(repoPath, false);
}

async function pickOtherRepoFolder() {
  repoPopoverOpen.value = false;
  if (!isElectron) {
    webRepoPathDraft.value = selectedRepoPath.value || "";
    webRepoModalOpen.value = true;
    await nextTick();
    webRepoInputRef.value?.focus();
    return;
  }
  const dir = await runWithErrorToast(notify, () =>
    window.myvibe.pickDirectory("选择本地项目文件夹")
  );
  if (dir) {
    await selectRepo(dir);
  }
}

async function submitWebRepoPath() {
  const dir = webRepoPathDraft.value.trim();
  if (!dir) return;
  webRepoModalOpen.value = false;
  await selectRepo(dir);
}

async function selectAgent(
  agentId: string,
  opts: { forceRead?: boolean; silent?: boolean; record?: boolean } = {}
) {
  const { forceRead = false, silent = false, record = false } = opts;
  const switching = selectedId.value !== agentId;
  const cachedText = getCachedAgentContent(agentId);
  const hasVisibleContent = !switching && (content.value !== "" || cachedText !== undefined);

  if (!silent) {
    editing.value = false;
    historyPopoverOpen.value = false;
  }
  selectedId.value = agentId;

  if (cachedText !== undefined && !forceRead) {
    if (content.value !== cachedText) {
      content.value = cachedText;
      editBuffer.value = cachedText;
    }
    detailLoading.value = false;
  } else if (!silent && !hasVisibleContent) {
    if (cachedText === undefined) content.value = "";
    detailLoading.value = true;
  }

  if (switching || !silent) {
    void loadBackups();
  }

  const prevContent = content.value;
  try {
    const detail = await runWithErrorToast(notify, () => window.myvibe.readAgentRuleFile(agentId));
    if (!detail) return;
    updateCachedAgentEntry(detail.entry);
    setCachedAgentContent(detail.entry.id, detail.content);
    entries.value = entries.value.map((e) => (e.id === detail.entry.id ? detail.entry : e));
    if (scopeMode.value === "global" && selectedId.value === agentId && !editing.value) {
      if (content.value !== detail.content) {
        content.value = detail.content;
        editBuffer.value = detail.content;
      }
      if (silent && !switching && detail.content !== prevContent) {
        void loadBackups();
      }
    }
    if (record && selectedId.value === agentId) {
      recordRecentVisit({
        uid: `agent:${detail.entry.id}`,
        kind: "agent",
        id: detail.entry.id,
        title: detail.entry.name,
        sub: detail.entry.filePath,
        badge: detail.entry.syncEnabled ? "已同步" : detail.entry.fileName
      });
    }
  } finally {
    if (selectedId.value === agentId) {
      detailLoading.value = false;
    }
  }
}

async function selectProjectFile(fileKey: ProjectRuleFileKey, record = false, silent = false) {
  const repoPath = selectedRepoPath.value;
  if (!repoPath) return;
  const switching = selectedProjectFileKey.value !== fileKey;
  if (!silent) {
    editing.value = false;
    historyPopoverOpen.value = false;
    backups.value = [];
  }
  selectedProjectFileKey.value = fileKey;
  if (!silent && (switching || content.value === "")) {
    detailLoading.value = true;
  }

  if (switching || !silent) {
    void loadBackups();
  }

  const prevContent = content.value;
  try {
    const detail = await runWithErrorToast(notify, () =>
      window.myvibe.readProjectRuleFile(repoPath, fileKey)
    );
    if (!detail) return;
    projectEntries.value = projectEntries.value.map((e) =>
      e.fileKey === detail.entry.fileKey ? detail.entry : e
    );
    if (
      scopeMode.value === "project" &&
      selectedRepoPath.value === repoPath &&
      selectedProjectFileKey.value === fileKey &&
      !editing.value
    ) {
      if (content.value !== detail.content) {
        content.value = detail.content;
        editBuffer.value = detail.content;
      }
      if (silent && !switching && detail.content !== prevContent) {
        void loadBackups();
      }
    }
    if (record && selectedRepoPath.value === repoPath && selectedProjectFileKey.value === fileKey) {
      recordProjectRuleVisit(detail.entry);
    }
  } finally {
    if (selectedProjectFileKey.value === fileKey) {
      detailLoading.value = false;
    }
  }
}

function recordProjectRuleVisit(entry: ProjectAgentRuleEntry) {
  recordRecentVisit({
    uid: `project-rule:${entry.repoPath}::${entry.fileKey}`,
    kind: "project-rule",
    id: entry.fileKey,
    title: entry.fileKey,
    sub: `${entry.repoName} · ${formatCompactPath(entry.filePath)}`,
    badge: projectStatusLabel(entry),
    repoPath: entry.repoPath,
    fileKey: entry.fileKey
  });
}

/** 项目规则变更后静默刷新全局项目规则索引，保证 Ctrl+K 检索不过期 */
function refreshProjectRuleIndex() {
  void warmAllProjectRules({ forceRefresh: true }).catch(() => {});
}

function startEdit() {
  if (!activeMeta.value?.editable) return;
  historyPopoverOpen.value = false;
  diffOverlay.value = null;
  editBuffer.value = content.value;
  editing.value = true;
  void nextTick(() => {
    editorRef.value?.focus();
  });
}

function cancelEdit() {
  editing.value = false;
  editBuffer.value = content.value;
}

async function saveRule() {
  const meta = activeMeta.value;
  if (!meta?.editable || saving.value) return;
  saving.value = true;
  const nextContent = editing.value ? editBuffer.value : content.value;
  try {
    if (scopeMode.value === "global") {
      const target = selectedEntry.value;
      if (!target) return;
      const detail = await runWithErrorToast(notify, () =>
        window.myvibe.saveAgentRuleFile(
          toIpcPlain({
            agentId: target.id,
            content: nextContent
          })
        )
      );
      if (!detail) return;
      content.value = detail.content;
      editBuffer.value = detail.content;
      editing.value = false;
      updateCachedAgentEntry(detail.entry);
      setCachedAgentContent(detail.entry.id, detail.content);
      entries.value = entries.value.map((e) => (e.id === detail.entry.id ? detail.entry : e));
      emit("catalog-updated", installedCount.value);
      emit("refresh-status");
      void loadBackups();
      notify(`已保存：${detail.entry.name}`);
      return;
    }

    const projectTarget = selectedProjectEntry.value;
    if (!projectTarget || !selectedRepoPath.value) return;
    const detail = await runWithErrorToast(notify, () =>
      window.myvibe.saveProjectRuleFile(
        toIpcPlain({
          repoPath: selectedRepoPath.value,
          fileKey: projectTarget.fileKey,
          content: nextContent
        })
      )
    );
    if (!detail) return;
    content.value = detail.content;
    editBuffer.value = detail.content;
    editing.value = false;
    projectEntries.value = projectEntries.value.map((e) =>
      e.fileKey === detail.entry.fileKey ? detail.entry : e
    );
    emit("refresh-status");
    refreshProjectRuleIndex();
    void loadBackups();
    notify(`已保存：${detail.entry.fileKey}`);
  } finally {
    saving.value = false;
  }
}

async function toggleSync(forceEnabled?: boolean) {
  const meta = activeMeta.value;
  if (!meta?.syncSupported || togglingSync.value) return;
  togglingSync.value = true;
  try {
    const nextEnabled = typeof forceEnabled === "boolean" ? forceEnabled : !meta.syncEnabled;
    if (scopeMode.value === "global") {
      const target = selectedEntry.value;
      if (!target) return;
      const res = await runWithErrorToast(notify, () =>
        window.myvibe.toggleAgentRuleSync(
          toIpcPlain({
            agentId: target.id,
            enabled: nextEnabled
          })
        )
      );
      if (!res) return;
      entries.value = res.entries;
      content.value = res.detail.content;
      editBuffer.value = res.detail.content;
      diffOverlay.value = null;
      updateCachedAgentEntry(res.detail.entry);
      setCachedAgentContent(res.detail.entry.id, res.detail.content);
      emit("catalog-updated", installedCount.value);
      emit("refresh-status");
      void loadBackups();
      notify(nextEnabled ? `已开启 ${target.name} 画像同步` : `已关闭 ${target.name} 画像同步`);
      return;
    }

    const projectTarget = selectedProjectEntry.value;
    if (!projectTarget || !selectedRepoPath.value) return;
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.toggleProjectRuleSync(
        toIpcPlain({
          repoPath: selectedRepoPath.value,
          fileKey: projectTarget.fileKey,
          enabled: nextEnabled
        })
      )
    );
    if (!res) return;
    projectEntries.value = res.entries;
    content.value = res.detail.content;
    editBuffer.value = res.detail.content;
    diffOverlay.value = null;
    emit("refresh-status");
    refreshProjectRuleIndex();
    void loadBackups();
    notify(
      nextEnabled
        ? `已开启 ${projectTarget.fileKey} 画像同步`
        : `已关闭 ${projectTarget.fileKey} 画像同步`
    );
  } finally {
    togglingSync.value = false;
  }
}

async function restoreBackup(backupId: string) {
  if (restoringBackupId.value) return;
  restoringBackupId.value = backupId;
  try {
    if (scopeMode.value === "global") {
      const target = selectedEntry.value;
      if (!target) return;
      const res = await runWithErrorToast(notify, () =>
        window.myvibe.restoreRuleBackup(
          toIpcPlain({
            backupId,
            agentId: target.id
          })
        )
      );
      if (!res) return;
      content.value = res.content;
      editBuffer.value = res.content;
      backups.value = res.backups;
      historyPopoverOpen.value = false;
      diffOverlay.value = null;
      setCachedAgentContent(target.id, res.content);
      const list = await warmAgentRulesStore({ forceRefresh: true }).catch(() => null);
      if (list) {
        entries.value = list;
        emit("catalog-updated", installedCount.value);
      }
      emit("refresh-status");
      notify("已恢复历史备份");
      return;
    }

    const projectTarget = selectedProjectEntry.value;
    if (!projectTarget || !selectedRepoPath.value) return;
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.restoreRuleBackup(
        toIpcPlain({
          backupId,
          repoPath: selectedRepoPath.value,
          fileKey: projectTarget.fileKey
        })
      )
    );
    if (!res) return;
    content.value = res.content;
    editBuffer.value = res.content;
    backups.value = res.backups;
    historyPopoverOpen.value = false;
    diffOverlay.value = null;
    const list = await window.myvibe
      .listProjectRuleFiles(selectedRepoPath.value)
      .catch(() => null);
    if (list) {
      projectEntries.value = list;
    }
    emit("refresh-status");
    refreshProjectRuleIndex();
    notify("已恢复历史备份");
  } finally {
    restoringBackupId.value = "";
  }
}

/** 当前选中规则文件的 IPC 目标（全局按 agentId，项目按 repoPath + fileKey） */
function currentRuleTarget():
  | { agentId: string }
  | { repoPath: string; fileKey: ProjectRuleFileKey }
  | null {
  if (scopeMode.value === "global") {
    return selectedEntry.value ? { agentId: selectedEntry.value.id } : null;
  }
  if (!selectedRepoPath.value || !selectedProjectEntry.value) return null;
  return { repoPath: selectedRepoPath.value, fileKey: selectedProjectEntry.value.fileKey };
}

function ruleTargetKey(): string {
  return scopeMode.value === "global"
    ? `g:${selectedId.value}`
    : `p:${selectedRepoPath.value}::${selectedProjectFileKey.value}`;
}

async function openBackupDiff(bk: AgentRuleBackupEntry) {
  const target = currentRuleTarget();
  if (!target || diffLoading.value) return;
  const key = ruleTargetKey();
  diffLoading.value = true;
  try {
    const detail = await runWithErrorToast(notify, () =>
      window.myvibe.readRuleBackup(toIpcPlain({ backupId: bk.backupId, ...target }))
    );
    if (!detail || ruleTargetKey() !== key) return;
    historyPopoverOpen.value = false;
    diffOverlay.value = {
      mode: "backup",
      title: `历史快照 ${formatBackupTime(bk.createdAt)}`,
      subtitle: `${backupReasonLabel(bk.reason)} · ${formatFileSize(bk.sizeBytes)}`,
      beforeText: content.value,
      afterText: detail.content,
      backupId: bk.backupId
    };
  } finally {
    diffLoading.value = false;
  }
}

async function openSyncPreview() {
  const meta = activeMeta.value;
  const target = currentRuleTarget();
  if (!meta?.syncSupported || !target || diffLoading.value) return;
  const key = ruleTargetKey();
  // 已开启但同步块缺失时预览“重新应用”，否则预览当前开关的反向结果
  const enabledNext = !meta.syncEnabled || !meta.hasSyncedBlock;
  diffLoading.value = true;
  try {
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.previewRuleSync(toIpcPlain({ ...target, enabled: enabledNext }))
    );
    if (!res || ruleTargetKey() !== key) return;
    historyPopoverOpen.value = false;
    diffOverlay.value = {
      mode: "sync",
      title: enabledNext ? "同步常驻画像后的变更" : "移除同步块后的变更",
      subtitle: meta.fileName,
      beforeText: res.currentContent,
      afterText: res.nextContent,
      syncEnabledNext: enabledNext
    };
  } finally {
    diffLoading.value = false;
  }
}

async function confirmDiffOverlay() {
  const overlay = diffOverlay.value;
  if (!overlay || diffApplying.value) return;
  diffApplying.value = true;
  try {
    // 成功后由 restoreBackup / toggleSync 自行清除 diffOverlay；失败时保留预览便于重试
    if (overlay.mode === "backup" && overlay.backupId) {
      await restoreBackup(overlay.backupId);
    } else if (overlay.mode === "sync") {
      await toggleSync(overlay.syncEnabledNext ?? true);
    }
  } finally {
    diffApplying.value = false;
  }
}

async function copyPath(filePath: string) {
  try {
    await navigator.clipboard.writeText(filePath);
    copiedPath.value = true;
    if (pathCopyTimer) window.clearTimeout(pathCopyTimer);
    pathCopyTimer = window.setTimeout(() => {
      copiedPath.value = false;
    }, 1500);
    notify(`已复制路径：${filePath}`);
  } catch {
    notify("写入剪贴板失败", true);
  }
}

async function copyRuleContent() {
  if (!content.value) return;
  try {
    await navigator.clipboard.writeText(content.value);
    copiedContent.value = true;
    if (contentCopyTimer) window.clearTimeout(contentCopyTimer);
    contentCopyTimer = window.setTimeout(() => {
      copiedContent.value = false;
    }, 1500);
    notify("已复制规则全文");
  } catch {
    notify("写入剪贴板失败", true);
  }
}

async function revealCurrentRule() {
  if (scopeMode.value === "global") {
    const target = selectedEntry.value;
    if (!target) return;
    await runWithErrorToast(notify, () => window.myvibe.revealAgentRuleFile(target.id));
    return;
  }
  const projectTarget = selectedProjectEntry.value;
  if (!projectTarget || !selectedRepoPath.value) return;
  await runWithErrorToast(notify, () =>
    window.myvibe.revealProjectRuleFile(selectedRepoPath.value, projectTarget.fileKey)
  );
}

async function copyL0ForCursor() {
  try {
    const l0 = await window.myvibe.compilePersonaPreview(toIpcPlain({ mode: "l0" }));
    const text = l0?.promptBlock || "";
    if (!text) {
      notify("暂无常驻画像规则可复制", true);
      return;
    }
    await navigator.clipboard.writeText(text);
    notify("已复制常驻画像规则，可粘贴至 Cursor Rules");
  } catch {
    notify("复制常驻画像规则失败", true);
  }
}

function onDocumentPointerDown(e: MouseEvent) {
  const target = e.target as Node | null;
  if (!target) return;
  if (repoPopoverOpen.value && repoPopoverWrapRef.value && !repoPopoverWrapRef.value.contains(target)) {
    repoPopoverOpen.value = false;
  }
  if (historyPopoverOpen.value && historyWrapRef.value && !historyWrapRef.value.contains(target)) {
    historyPopoverOpen.value = false;
  }
}

function onKeyDown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    if (editing.value && activeMeta.value?.editable) {
      e.preventDefault();
      void saveRule();
    }
    return;
  }
  if (e.key === "Escape") {
    if (webRepoModalOpen.value) {
      e.preventDefault();
      webRepoModalOpen.value = false;
      return;
    }
    if (historyPopoverOpen.value) {
      e.preventDefault();
      historyPopoverOpen.value = false;
      return;
    }
    if (diffOverlay.value && !diffApplying.value) {
      e.preventDefault();
      diffOverlay.value = null;
      return;
    }
    if (repoPopoverOpen.value) {
      e.preventDefault();
      repoPopoverOpen.value = false;
      return;
    }
    if (immersive.value) {
      e.preventDefault();
      immersive.value = false;
      return;
    }
    if (editing.value && editBuffer.value === content.value) {
      e.preventDefault();
      cancelEdit();
    }
  }
}

watch(
  () => props.focusSeq,
  async () => {
    const targetId = props.focusAgentId;
    if (!targetId) return;
    if (scopeMode.value !== "global") {
      scopeMode.value = "global";
      persistScope("global");
    }
    if (entries.value.length === 0) {
      await loadEntries(false);
    }
    const found = entries.value.find((e) => e.id === targetId);
    if (found) {
      if (!found.clientInstalled && !found.fileExists) {
        filterMode.value = "all";
      } else if (
        (filterMode.value === "synced" && !found.syncEnabled) ||
        (filterMode.value === "configured" && (!found.fileExists || found.sizeBytes === 0))
      ) {
        filterMode.value = "installed";
      }
      await selectAgent(targetId, { record: true });
      await nextTick();
      document
        .getElementById(`agent-card-${targetId}`)
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  },
  { immediate: true }
);

// 切换范围 / 仓库 / 文件 / 进入编辑时关闭 Diff 预览
watch([scopeMode, selectedId, selectedRepoPath, selectedProjectFileKey, editing], () => {
  diffOverlay.value = null;
});

// 全局检索跳转到指定项目规则文件
watch(
  () => props.focusProjectJump?.seq,
  async () => {
    const jump = props.focusProjectJump;
    if (!jump) return;
    if (scopeMode.value !== "project") {
      scopeMode.value = "project";
      persistScope("project");
    }
    editing.value = false;
    repoPopoverOpen.value = false;
    const repoChanged = selectedRepoPath.value !== jump.repoPath;
    if (repoChanged) {
      selectedRepoPath.value = jump.repoPath;
      persistRepoPath(jump.repoPath);
      projectEntries.value = [];
      content.value = "";
      editBuffer.value = "";
      backups.value = [];
    }
    selectedProjectFileKey.value = jump.fileKey;
    if (localGitRepos.value.length === 0) void loadLocalRepos(false);
    if (repoChanged || projectEntries.value.length === 0) {
      await loadProjectEntries(jump.repoPath, true);
      const hit = projectEntries.value.find((e) => e.fileKey === jump.fileKey);
      if (hit) recordProjectRuleVisit(hit);
    } else {
      await selectProjectFile(jump.fileKey, true);
    }
    await nextTick();
    document
      .getElementById(`project-card-${jump.fileKey}`)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  },
  { immediate: true }
);

/** 仅在本页处于激活态时监听全局键盘 / 点击（KeepAlive 缓存页不抢事件） */
useActiveDomListeners(() => {
  window.addEventListener("keydown", onKeyDown);
  document.addEventListener("mousedown", onDocumentPointerDown);
  return () => {
    window.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("mousedown", onDocumentPointerDown);
  };
});

let skipFirstActivation = true;
let silentRefreshInflight = false;

async function triggerSilentRefresh() {
  if (editing.value || silentRefreshInflight) return;
  silentRefreshInflight = true;
  try {
    if (scopeMode.value === "global") {
      await loadEntries(true, { silent: true });
    } else if (selectedRepoPath.value) {
      await loadProjectEntries(selectedRepoPath.value, true, true);
    }
  } finally {
    silentRefreshInflight = false;
  }
}

onMounted(() => {
  stopPersonaWatch = window.myvibe.onPersonaUpdated(() => {
    void triggerSilentRefresh();
  });
  if (scopeMode.value === "project") {
    void initProjectScope();
  }
  void loadEntries(true);
});

// KeepAlive 切回本页时静默同步最新磁盘与画像内容（不闪骨架、不重写图标缓存）
onActivated(() => {
  if (skipFirstActivation) {
    skipFirstActivation = false;
    return;
  }
  void triggerSilentRefresh();
});

onBeforeUnmount(() => {
  if (pathCopyTimer) window.clearTimeout(pathCopyTimer);
  if (contentCopyTimer) window.clearTimeout(contentCopyTimer);
  stopPersonaWatch?.();
});
</script>

<style scoped>
.scope-switch {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
}

.scope-tab {
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}

.scope-tab:hover:not(.is-active) {
  color: var(--text-1);
  background: rgba(255, 255, 255, 0.55);
}

.scope-tab.is-active {
  background: var(--bg-canvas);
  color: var(--text-1);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.project-selector-anchor {
  position: relative;
}

.project-selector-btn {
  width: 100%;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-canvas);
  color: var(--text-1);
  font-family: inherit;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 8px;
  text-align: left;
  transition: border-color 0.12s ease, background 0.12s ease;
}

.project-selector-btn:hover,
.project-selector-btn.is-open {
  border-color: var(--border-strong);
  background: var(--bg-subtle);
}

.project-selector-icon {
  color: var(--text-2);
  flex: none;
}

.project-selector-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.project-selector-name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.project-selector-path {
  font-size: 11px;
  font-family: Consolas, "Cascadia Code", ui-monospace, monospace;
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.project-selector-chevron {
  color: var(--text-3);
  flex: none;
  transition: transform 0.14s ease;
}

.project-selector-btn.is-open .project-selector-chevron {
  transform: rotate(180deg);
}

.project-repo-popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 60;
  max-height: 260px;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: var(--bg-canvas);
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.12);
  overflow: hidden;
}

.project-repo-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 4px 4px;
}

.project-repo-scroll::-webkit-scrollbar {
  width: 4px;
}

.project-repo-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.project-repo-scroll::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.project-repo-scroll:hover::-webkit-scrollbar-thumb {
  background: rgba(18, 23, 33, 0.22);
}

.project-repo-scroll::-webkit-scrollbar-thumb:hover {
  background: rgba(18, 23, 33, 0.36);
}

.project-repo-sticky {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--bg-canvas);
  padding: 6px 6px 4px;
}

.project-repo-filter {
  width: 100%;
  height: 28px;
  padding: 0 8px;
  border: none;
  border-radius: 6px;
  background: var(--bg-subtle);
  color: var(--text-1);
  font-size: 12px;
  font-family: inherit;
  outline: none;
}

.project-repo-filter::placeholder {
  color: var(--text-3);
}

.project-repo-item {
  width: 100%;
  border: none;
  background: transparent;
  padding: 7px 8px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  color: var(--text-1);
  text-align: left;
  font-family: inherit;
  transition: background 0.12s ease;
}

.project-repo-item:hover,
.project-repo-item.is-selected {
  background: var(--bg-hover);
}

.project-repo-item-name {
  font-size: 12.5px;
  font-weight: 600;
  flex: none;
  max-width: 46%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.project-repo-item-path {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  font-family: Consolas, "Cascadia Code", ui-monospace, monospace;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.project-repo-empty {
  padding: 14px 10px;
  font-size: 12px;
  color: var(--text-3);
  text-align: center;
}

.project-repo-foot {
  flex: none;
  border-top: 1px solid var(--border);
  padding: 4px;
  background: var(--bg-canvas);
}

.project-repo-other {
  width: 100%;
  border: none;
  background: transparent;
  padding: 7px 9px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  gap: 6px;
  text-align: left;
  font-size: 12px;
  font-family: inherit;
  color: var(--text-2);
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.project-repo-other:hover {
  background: var(--bg-hover);
  color: var(--text-1);
}

.project-card-hint {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--text-2);
  line-height: 1.35;
  word-break: break-word;
}

.detail-header {
  flex-wrap: wrap;
  row-gap: 8px;
}

.detail-header-left {
  flex: 1 1 220px;
  min-width: 200px;
}

.detail-title {
  flex-wrap: nowrap;
  min-width: 0;
}

.detail-title > span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-header-actions {
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.history-anchor {
  position: relative;
  display: inline-flex;
}

.btn.is-history-open {
  background: var(--bg-hover);
  border-color: var(--border-strong);
}

.history-popover {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 60;
  width: 344px;
  max-width: min(360px, calc(100vw - 32px));
  max-height: 260px;
  overflow-y: auto;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: var(--bg-canvas);
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.12);
  padding: 4px;
}

.history-popover::-webkit-scrollbar {
  width: 4px;
}

.history-popover::-webkit-scrollbar-track {
  background: transparent;
}

.history-popover::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
}

.history-popover:hover::-webkit-scrollbar-thumb {
  background: rgba(18, 23, 33, 0.22);
}

.history-popover::-webkit-scrollbar-thumb:hover {
  background: rgba(18, 23, 33, 0.36);
}

.history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 9px;
  border-radius: 7px;
  transition: background 0.12s ease;
}

.history-item:hover {
  background: var(--bg-subtle);
}

.history-item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.history-item-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: nowrap;
}

.history-time {
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-1);
  white-space: nowrap;
}

.history-reason {
  font-size: 10.5px;
  line-height: 1.2;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--text-2);
  white-space: nowrap;
}

.history-reason.is-sync {
  background: #eff6ff;
  border-color: #bfdbfe;
  color: #1d4ed8;
}

.history-reason.is-restore {
  background: var(--warn-bg);
  border-color: var(--warn-border);
  color: var(--warn-text);
}

.history-size {
  font-size: 11px;
  color: var(--text-3);
  white-space: nowrap;
}

.history-snippet {
  font-size: 11.5px;
  color: var(--text-2);
  font-family: Consolas, "Cascadia Code", ui-monospace, monospace;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.history-restore-btn {
  height: 26px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid var(--border-strong);
  background: var(--bg-canvas);
  color: var(--text-1);
  font-size: 11.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  flex: none;
  white-space: nowrap;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.history-restore-btn:hover:not(:disabled) {
  background: var(--btn-ink);
  border-color: var(--btn-ink);
  color: #ffffff;
}

.history-item-actions {
  display: flex;
  align-items: center;
  gap: 5px;
  flex: none;
}

.agent-diff-stage {
  display: flex;
  flex-direction: column;
}

.history-restore-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.web-repo-modal {
  width: min(440px, 92vw);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.web-repo-modal-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-1);
}

.web-repo-modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
