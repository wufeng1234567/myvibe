<template>
  <div class="persona-page">
    <!-- 顶部开发画像开关、提炼模型、项目提取与实时思维链控制条 -->
    <header class="persona-toolbar">
      <div class="persona-toolbar-left">
        <button
          type="button"
          class="btn btn-sm"
          :class="overview?.config.enabled ? 'btn-primary' : ''"
          data-tip="从日常对话自动收集开发偏好"
          @click="toggleCaptureEnabled"
        >
          <LineIcon :name="overview?.config.enabled ? 'check' : 'x'" :size="13" />
          <span>{{ overview?.config.enabled ? '自动学习' : '已暂停' }}</span>
        </button>

        <span
          v-if="overview?.config.enabled"
          class="tip-anchor"
          data-tip="自动：高频习惯直接写入画像｜手动：需先点采纳"
        >
          <select
            :value="overview.config.mode"
            class="toolbar-select"
            @change="changeCaptureMode(($event.target as HTMLSelectElement).value as 'auto' | 'review')"
          >
            <option value="auto">自动生效</option>
            <option value="review">手动确认</option>
          </select>
        </span>

        <span class="tip-anchor" data-tip="负责从对话中归纳开发习惯的模型">
          <select
            v-model="localReflectionModel"
            class="toolbar-select"
            @change="changeReflectionModel(localReflectionModel)"
          >
            <option value="">
              默认模型 ({{ findModelShortName(aiConfig?.defaultTextModel, textModels) }})
            </option>
            <option v-for="m in textModels" :key="m.id" :value="m.id">
              {{ formatModelShortLabel(m, textModels) }}
            </option>
          </select>
        </span>

        <span
          v-if="activePersonaModelObj && activePersonaModelObj.reasoningLevels.length > 0"
          class="tip-anchor"
          data-tip="提炼模型的推理思考深度"
        >
          <select
            v-model="localPersonaEffort"
            class="toolbar-select toolbar-select-compact"
            @change="changePersonaEffort(localPersonaEffort)"
          >
            <option v-for="lv in activePersonaModelObj.reasoningLevels" :key="lv" :value="lv">
              {{ formatReasoningLevel(lv) }}
            </option>
          </select>
        </span>
      </div>

      <div class="persona-toolbar-right">
        <div ref="repoPopoverWrapRef" class="persona-repo-anchor">
          <button
            type="button"
            class="btn btn-sm"
            :disabled="scanningGit"
            data-tip="识别本地项目的技术栈与提交格式"
            @click="toggleRepoPopover"
          >
            <LineIcon name="folder-open" :size="13" />
            <span>{{ scanningGit ? '扫描中…' : '从项目提取' }}</span>
            <LineIcon name="chevron-down" :size="11" />
          </button>

          <div v-if="repoPopoverOpen" class="persona-repo-popover">
            <div class="persona-repo-head">扫描项目配置与最近提交</div>
            <div v-if="localGitRepos.length > 0" class="persona-repo-list">
              <button
                v-for="repo in localGitRepos"
                :key="repo.path"
                type="button"
                class="persona-repo-item"
                @click="scanSelectedRepo(repo.path)"
              >
                <LineIcon name="folder" :size="13" />
                <span class="persona-repo-name">{{ repo.name }}</span>
                <span class="persona-repo-path">{{ repo.path }}</span>
              </button>
            </div>
            <div v-else class="persona-repo-empty">未在旁路目录发现 Git 项目</div>
            <div class="persona-repo-foot">
              <button type="button" class="persona-repo-other" @click="pickOtherGitRepo">
                选择其他项目文件夹…
              </button>
            </div>
          </div>
        </div>

        <button
          v-if="activeTrace"
          type="button"
          class="btn btn-sm"
          :class="{ 'is-trace-open': traceOpen }"
          data-tip="查看模型思维链、提示词与原始输出"
          @click="traceOpen = !traceOpen"
        >
          <LineIcon name="eye" :size="13" />
          <span>思考过程</span>
        </button>

        <button
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="reflecting || (overview?.totalPendingCount || 0) === 0"
          data-tip="立即调用模型从待处理对话归纳习惯"
          @click="triggerReflectNow"
        >
          <LineIcon name="sparkles" :size="13" />
          <span>
            {{
              reflecting
                ? reflectingButtonLabel
                : `立即提炼${overview?.totalPendingCount ? ` (${overview.totalPendingCount})` : ''}`
            }}
          </span>
        </button>
      </div>
    </header>

    <!-- 浏览器模式辅助路径输入框 -->
    <div v-if="webGitInputOpen" class="persona-inline-bar">
      <input
        v-model="webGitPathDraft"
        class="input"
        placeholder="输入本地 Git 项目绝对路径（如 D:\my-project）..."
        @keydown.enter="submitWebGitScan"
      />
      <button type="button" class="btn btn-primary btn-sm" @click="submitWebGitScan">开始扫描</button>
      <button type="button" class="btn btn-sm" @click="webGitInputOpen = false">取消</button>
    </div>

    <!-- 本地网关报错 / 额度告警横幅（保留队列零丢失并引导快速恢复） -->
    <div
      v-if="overview?.runtime.lastErrorCode && overview.runtime.lastErrorCode !== 'NONE'"
      class="alert-box danger persona-error-banner"
    >
      <div class="persona-error-main">
        <LineIcon name="alert" :size="16" />
        <div>
          <div class="persona-error-title">
            画像后台提炼异常 [{{ formatGatewayErrorCode(overview.runtime.lastErrorCode) }}]
            <span v-if="overview.runtime.circuitOpen" class="tag-pill">已自动熔断保护</span>
          </div>
          <div class="meta-line" style="margin-top: 2px; color: inherit">
            {{ overview.runtime.lastErrorMessage }}（待提炼队列已安全保留 {{ overview.totalPendingCount }} 条记录）
          </div>
        </div>
      </div>
      <div class="persona-error-actions">
        <button type="button" class="btn btn-sm" @click="emit('jump-ai')">前往模型网关检查</button>
        <button type="button" class="btn btn-primary btn-sm" :disabled="reflecting" @click="triggerReflectNow">
          立即重试提炼
        </button>
      </div>
    </div>

    <!-- 可收起实时思维链 / 原始输出 / 提示词透视区 -->
    <section v-if="traceOpen && activeTrace" class="persona-trace-panel">
      <div class="persona-trace-head">
        <div class="persona-trace-status">
          <span
            class="tag-pill"
            :class="{
              'is-running': activeTrace.status === 'running',
              'is-error': activeTrace.status === 'failed'
            }"
          >
            {{ tracePhaseLabel }}
          </span>
          <span class="meta-line" style="margin-top: 0">
            {{ activeTrace.model || '默认模型' }}
            <template v-if="activeTrace.reasoningEffort">· {{ formatReasoningLevel(activeTrace.reasoningEffort) }}</template>
            · {{ traceElapsedText }}
          </span>
          <span
            v-if="activeTrace.attachedImageCount && activeTrace.attachedImageCount > 0"
            class="badge"
            data-tip="提炼时已将本批截图一并送入多模态视觉理解"
          >
            已连入 {{ activeTrace.attachedImageCount }} 张截图视觉
          </span>
        </div>

        <div class="persona-trace-actions">
          <button
            type="button"
            class="view-switch-inline"
            :class="{ 'is-active': traceTab === 'output' }"
            @click="traceTab = 'output'"
          >
            思维链与输出
          </button>
          <button
            type="button"
            class="view-switch-inline"
            :class="{ 'is-active': traceTab === 'prompt' }"
            @click="traceTab = 'prompt'"
          >
            发送的提示词
          </button>
          <button
            type="button"
            class="btn btn-sm"
            data-tip="复制完整思维链、提示词与输出用于优化调教"
            @click="copyTraceForAi"
          >
            <LineIcon name="clipboard" :size="12" />
            <span>复制给 AI 优化</span>
          </button>
          <button
            type="button"
            class="btn btn-sm btn-icon-only"
            title="收起面板"
            @click="traceOpen = false"
          >
            <LineIcon name="x" :size="12" />
          </button>
        </div>
      </div>

      <div class="persona-trace-body">
        <template v-if="traceTab === 'output'">
          <div class="persona-trace-block">
            <div class="persona-trace-label">模型思考过程（思维链）</div>
            <pre class="persona-trace-pre">{{
              activeTrace.reasoningContent ||
              (activeTrace.status === 'running' ? '正在等待模型返回思维链…' : '（当前模型或档位未返回独立思维链）')
            }}</pre>
          </div>
          <div class="persona-trace-block">
            <div class="persona-trace-label-row">
              <span class="persona-trace-label">模型正式输出（JSON）</span>
              <template v-if="activeTrace.status === 'succeeded' && activeTrace.summary">
                <span
                  v-if="
                    activeTrace.summary.promotedCount +
                      activeTrace.summary.observedCount +
                      activeTrace.summary.supersededCount ===
                    0
                  "
                  class="badge persona-trace-summary-pill"
                  data-tip="一次性指令或系统上下文返回空数组属正常过滤"
                >
                  全部滤噪 · 跳过 {{ activeTrace.summary.ignoredCount || activeTrace.inputItemCount }} 条非习惯内容
                </span>
                <span v-else class="badge persona-trace-summary-pill">
                  采纳 {{ activeTrace.summary.promotedCount }} · 待确认 {{ activeTrace.summary.observedCount }} · 滤噪
                  {{ activeTrace.summary.ignoredCount }}
                </span>
              </template>
            </div>
            <pre class="persona-trace-pre">{{
              activeTrace.rawOutput || (activeTrace.status === 'running' ? '思考完成后开始生成 JSON…' : '（无正式输出）')
            }}</pre>
          </div>
          <div v-if="activeTrace.errorMessage" class="meta-line" style="color: var(--danger-text)">
            异常信息：{{ activeTrace.errorMessage }}
          </div>
        </template>
        <template v-else>
          <div class="persona-trace-block">
            <div class="persona-trace-label">System Prompt</div>
            <pre class="persona-trace-pre">{{ activeTrace.systemPrompt }}</pre>
          </div>
          <div class="persona-trace-block">
            <div class="persona-trace-label">本次输入对话与现有画像（User Prompt）</div>
            <pre class="persona-trace-pre">{{ activeTrace.userPrompt || '（尚未生成上下文）' }}</pre>
          </div>
        </template>
      </div>
    </section>

    <!-- 双栏白盒画像主工作区 -->
    <div class="persona-split">
      <!-- 左栏：待确认习惯 / 待提炼对话 / 不学习的目录 -->
      <section class="persona-pane">
        <div class="persona-pane-head">
          <div class="seg-group persona-seg-group" role="tablist" aria-label="画像待处理队列">
            <button
              type="button"
              class="seg-btn"
              :class="{ active: leftTab === 'candidates' }"
              data-tip="出现 1 次的新习惯，点采纳即长期生效"
              @click="leftTab = 'candidates'"
            >
              待确认 ({{ overview?.candidates.length || 0 }})
            </button>
            <button
              type="button"
              class="seg-btn"
              :class="{ active: leftTab === 'inbox' }"
              data-tip="攒满自动提炼，也可点右上角立即提炼"
              @click="leftTab = 'inbox'"
            >
              待提炼 ({{ overview?.totalPendingCount || 0 }})
            </button>
            <button
              type="button"
              class="seg-btn"
              :class="{ active: leftTab === 'excluded' }"
              data-tip="不参与画像学习的忽略目录"
              @click="leftTab = 'excluded'"
            >
              忽略 ({{ overview?.config.excludedWorkspaces.length || 0 }})
            </button>
          </div>
          <div v-if="leftTab === 'candidates'" class="persona-head-actions">
            <button
              type="button"
              class="btn btn-sm persona-head-btn"
              data-tip="直接编辑 OBSERVATIONS.md 原始文件"
              @click="obsRawEdit = !obsRawEdit"
            >
              <LineIcon name="edit" :size="12" />
              <span>{{ obsRawEdit ? '卡片视图' : '编辑源码' }}</span>
            </button>
          </div>
          <div v-else-if="leftTab === 'inbox'" class="persona-head-actions">
            <button
              type="button"
              class="btn btn-sm persona-head-btn"
              :disabled="syncingSessions"
              data-tip="增量采集多 Agent 本地对话"
              @click="syncSessionsManual"
            >
              <LineIcon name="refresh" :size="13" :class="{ 'is-spinning': syncingSessions }" />
              <span>同步会话</span>
            </button>
            <button
              v-if="(overview?.totalPendingCount || 0) > 0"
              type="button"
              class="btn btn-sm persona-head-btn"
              @click="clearInboxAll"
            >
              清空队列
            </button>
          </div>
        </div>

        <div class="persona-pane-body">
          <!-- Tab 1: 待确认习惯 -->
          <template v-if="leftTab === 'candidates'">
            <div v-if="obsRawEdit" class="persona-raw-wrap">
              <textarea v-model="obsMarkdownDraft" class="textarea persona-raw-textarea" />
              <div class="persona-raw-footer">
                <span class="meta-line" style="margin-top: 0">直接修改 OBSERVATIONS.md 并保存</span>
                <button type="button" class="btn btn-primary btn-sm" :disabled="savingMd" @click="saveObsMd">
                  保存 OBSERVATIONS.md
                </button>
              </div>
            </div>
            <div v-else-if="overview?.candidates.length" class="persona-card-list">
              <div
                v-for="c in overview.candidates"
                :id="`persona-item-${c.id}`"
                :key="c.id"
                class="persona-item-card"
                :class="{ 'is-highlighted': highlightedItemId === c.id }"
              >
                <div class="persona-item-top">
                  <div class="persona-rule-tags">
                    <span class="tag-pill">{{ formatDimension(c.dimension) }}</span>
                    <span class="badge">{{ c.scope || 'global' }}</span>
                  </div>
                  <div class="persona-rule-card-actions">
                    <span class="persona-hit-count">命中 {{ c.hits }} 次</span>
                  </div>
                </div>
                <div class="persona-item-rule">{{ c.rule }}</div>
                <div v-if="c.evidence" class="meta-line" style="margin-top: 4px">依据：{{ c.evidence }}</div>
                <div class="persona-item-actions">
                  <button
                    type="button"
                    class="btn btn-primary btn-sm"
                    data-tip="正式写入右侧长期画像"
                    @click="promoteCandidate(c.id)"
                  >
                    采纳
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm"
                    data-tip="丢弃这条候选习惯"
                    @click="removeCandidate(c.id)"
                  >
                    忽略
                  </button>
                </div>
              </div>
            </div>
            <div v-else class="empty-state" style="min-height: 240px">
              <div class="meta-line">暂无待确认习惯。</div>
            </div>
          </template>

          <!-- Tab 2: 待提炼队列（持续对话问答流 + 独立行为切片） -->
          <template v-else-if="leftTab === 'inbox'">
            <div v-if="(overview?.totalPendingCount || 0) > 0" class="persona-card-list">
              <div v-for="turn in overview?.dialogueTurns || []" :key="turn.turnId" class="persona-item-card">
                <div class="persona-item-top">
                  <div class="persona-rule-tags">
                    <span class="tag-pill">对话问答流</span>
                    <span v-if="turn.workspaceLabel" class="badge">{{ turn.workspaceLabel }}</span>
                    <span v-if="turn.sourceAgent" class="badge persona-agent-badge">
                      {{ formatSourceAgent(turn.sourceAgent) }}
                    </span>
                    <button
                      v-if="turn.attachments && turn.attachments.length > 0"
                      type="button"
                      class="badge badge-clickable"
                      title="点击查看截图附件"
                      @click="openAttachmentPreview(turn.attachments, 0)"
                    >
                      <LineIcon name="file-image" :size="11" />
                      <span>查看截图 ({{ turn.attachments.length }})</span>
                    </button>
                    <span v-else-if="turn.hasAttachment" class="badge" title="旧记录未保存原图副本">含截图/附件</span>
                  </div>
                  <div class="persona-rule-card-actions">
                    <button
                      type="button"
                      class="btn btn-sm btn-icon-only persona-card-icon-btn"
                      data-tip="移除该轮对话"
                      @click="removeDialogueTurn(turn.turnId)"
                    >
                      <LineIcon name="trash" :size="12" />
                    </button>
                  </div>
                </div>
                <div class="persona-item-rule">{{ turn.userQuery }}</div>
                <div v-if="turn.attachments && turn.attachments.length > 0" class="persona-turn-thumbs">
                  <button
                    v-for="(att, idx) in turn.attachments.slice(0, 4)"
                    :key="att"
                    type="button"
                    class="persona-thumb-btn"
                    title="点击放大查看截图"
                    @click="openAttachmentPreview(turn.attachments, idx)"
                  >
                    <img :src="getAttachmentUrl(att)" alt="对话截图附件" loading="lazy" />
                  </button>
                  <button
                    v-if="turn.attachments.length > 4"
                    type="button"
                    class="persona-thumb-more"
                    title="查看其余截图"
                    @click="openAttachmentPreview(turn.attachments, 4)"
                  >
                    +{{ turn.attachments.length - 4 }}
                  </button>
                </div>
                <div v-if="turn.assistantSummary" class="meta-line" style="margin-top: 4px">
                  AI 背景：{{ turn.assistantSummary }}
                </div>
              </div>

              <div v-for="item in overview?.inboxItems || []" :key="item.id" class="persona-item-card">
                <div class="persona-item-top">
                  <div class="persona-rule-tags">
                    <span class="tag-pill">{{ formatSignalType(item.signalType) }}</span>
                    <span class="badge">{{ formatDimension(item.dimension) }}</span>
                    <span v-if="item.workspaceLabel" class="meta-line" style="margin-top: 0">{{ item.workspaceLabel }}</span>
                  </div>
                  <div class="persona-rule-card-actions">
                    <button
                      type="button"
                      class="btn btn-sm btn-icon-only persona-card-icon-btn"
                      data-tip="移除该切片"
                      @click="removeInboxItem(item.id)"
                    >
                      <LineIcon name="trash" :size="12" />
                    </button>
                  </div>
                </div>
                <div class="persona-item-rule">{{ item.scene }}</div>
                <div v-if="item.userQuote" class="meta-line" style="margin-top: 4px">摘录：{{ item.userQuote }}</div>
                <div v-if="item.contextSummary" class="meta-line" style="margin-top: 2px">
                  背景：{{ item.contextSummary }}
                </div>
              </div>
            </div>
            <div v-else class="empty-state" style="min-height: 240px">
              <div class="meta-line">待提炼对话为空（攒满 {{ overview?.config.autoReflectThreshold || 4 }} 条后自动提炼）。</div>
              <div v-if="activeTrace && activeTrace.status === 'succeeded'" class="persona-inbox-receipt">
                <div class="meta-line" style="margin-top: 0">
                  最近已于 {{ formatTraceTime(activeTrace.completedAt || activeTrace.startedAt) }} 自动提炼
                  {{ activeTrace.inputItemCount }} 条对话（采纳 {{ activeTrace.summary?.promotedCount || 0 }} · 待确认
                  {{ activeTrace.summary?.observedCount || 0 }} · 滤噪 {{ activeTrace.summary?.ignoredCount || 0 }}）
                </div>
                <button type="button" class="btn btn-sm" @click="openLatestTracePrompt">
                  查看最近提炼
                </button>
              </div>
            </div>
          </template>

          <!-- Tab 3: 忽略项目列表 -->
          <template v-else>
            <div class="persona-exclude-add">
              <input
                v-model="excludePathDraft"
                class="input"
                placeholder="输入不参与画像学习的项目根目录..."
                @keydown.enter="addExcludedPath"
              />
              <button v-if="isElectron" type="button" class="btn btn-sm" @click="pickExcludedDir">选择目录</button>
              <button type="button" class="btn btn-primary btn-sm" @click="addExcludedPath">添加</button>
            </div>
            <div v-if="unexcludedGitRepos.length > 0" class="persona-exclude-quick">
              <span class="meta-line" style="margin-top: 0">可一键忽略本机项目：</span>
              <button
                v-for="repo in unexcludedGitRepos"
                :key="repo.path"
                type="button"
                class="chip"
                :data-tip="repo.path"
                @click="quickExcludeRepo(repo.path)"
              >
                + {{ repo.name }}
              </button>
            </div>
            <div v-if="overview?.config.excludedWorkspaces.length" class="persona-card-list">
              <div v-for="dir in overview.config.excludedWorkspaces" :key="dir" class="persona-exclude-row">
                <span class="persona-exclude-path" :title="dir">{{ dir }}</span>
                <button type="button" class="btn btn-sm" @click="removeExcludedPath(dir)">取消忽略</button>
              </div>
            </div>
            <div v-else class="empty-state" style="min-height: 180px">
              <div class="meta-line">暂无忽略目录。</div>
            </div>
          </template>
        </div>
      </section>

      <PaneResizer
        storage-key="myvibe:pane-width:persona"
        css-var="--persona-left-width"
        variant="gap"
        :default-width="440"
        :min-width="300"
        :max-width="720"
        :min-opposite-width="380"
        clear-var-on-reset
      />

      <!-- 右栏：长期画像 2.0 (规则视图 / AI 视角模拟 / 白盒 Markdown) -->
      <section class="persona-pane">
        <div class="persona-pane-head">
          <div class="persona-pane-title-group">
            <strong style="font-size: 13.5px; white-space: nowrap">长期画像 (PROFILE.md)</strong>
            <span class="badge" :data-tip="headerBadgeTip">
              常驻 {{ l0Preview?.l0Count ?? overview?.coreBulletCount ?? 0 }} 条 · 总库
              {{ overview?.coreBulletCount || 0 }} / {{ overview?.maxProfileCapacity || 48 }} 条 · 约
              {{ l0Preview?.estimatedTokens ?? overview?.estimatedTokens ?? 0 }} tok
            </span>
            <button
              v-if="syncedRuleLabel"
              type="button"
              class="persona-sync-jump-pill"
              data-tip="前往「Agent 规则」直达对应客户端校验同步内容"
              @click="jumpToSyncedAgent"
            >
              {{ syncedRuleLabel }} →
            </button>
          </div>
          <div class="persona-head-actions">
            <button
              type="button"
              class="btn btn-sm persona-head-btn"
              :class="{ 'btn-primary': addingRule }"
              data-tip="直接添加长期习惯并热同步各端"
              @click="toggleAddRuleForm"
            >
              <LineIcon name="plus" :size="13" />
              <span>新增规则</span>
            </button>
            <div class="seg-group persona-seg-group" role="tablist" aria-label="长期画像视图">
              <button
                type="button"
                class="seg-btn"
                :class="{ active: rightViewMode === 'rules' }"
                data-tip="结构化查看每条习惯、置顶常驻层并核对正反例"
                @click="rightViewMode = 'rules'"
              >
                规则视图
              </button>
              <button
                type="button"
                class="seg-btn"
                :class="{ active: rightViewMode === 'ai' }"
                data-tip="模拟 AI 在真实提问下实际收到的分层画像上下文"
                @click="switchToAiView"
              >
                AI 视角
              </button>
              <button
                type="button"
                class="seg-btn"
                :class="{ active: rightViewMode === 'markdown' }"
                data-tip="直接查看或手改原始 PROFILE.md 文件"
                @click="rightViewMode = 'markdown'"
              >
                Markdown
              </button>
            </div>
            <button
              type="button"
              class="btn btn-sm btn-icon-only persona-head-btn"
              data-tip="打开本地画像数据目录"
              @click="openDataFolder"
            >
              <LineIcon name="folder-open" :size="13" />
            </button>
          </div>
        </div>

        <div class="persona-pane-body">
          <!-- 视图 1：结构化规则视图 -->
          <div v-if="rightViewMode === 'rules'" class="persona-rules-view">
            <!-- 1-Click 新增规则内联表单 -->
            <form
              v-if="addingRule"
              class="persona-item-card persona-rule-form"
              @submit.prevent="saveRuleForm('add')"
              @keydown="handleRuleFormKeydown($event, 'add')"
            >
              <div class="persona-form-row-2">
                <select v-model="addDraft.dimension" class="select persona-form-select">
                  <option v-for="opt in DIMENSION_OPTIONS" :key="opt.value" :value="opt.value">
                    {{ opt.label }}
                  </option>
                </select>
                <div class="persona-form-scope-wrap">
                  <select v-model="addDraft.scopePreset" class="select persona-form-select">
                    <option v-for="opt in SCOPE_OPTIONS" :key="opt.value" :value="opt.value">
                      {{ opt.label }}
                    </option>
                  </select>
                  <input
                    v-if="addDraft.scopePreset === '__custom__'"
                    v-model="addDraft.customScope"
                    class="input input-compact"
                    placeholder="如 stack:electron"
                  />
                </div>
              </div>
              <input
                ref="addRuleInputRef"
                v-model="addDraft.rule"
                class="input input-compact"
                placeholder="规则正文 *（必填，简洁可执行的开发习惯）"
              />
              <div class="persona-form-row-2">
                <input
                  v-model="addDraft.when"
                  class="input input-compact"
                  placeholder="触发条件（可选，如：设计按钮文案时）"
                />
                <input
                  v-model="addDraft.dont"
                  class="input input-compact"
                  placeholder="明确反例（可选，如：禁冗长说明）"
                />
              </div>
              <div class="persona-form-footer">
                <label class="persona-pin-check">
                  <input v-model="addDraft.pinned" type="checkbox" />
                  <span>常驻置顶</span>
                </label>
                <div class="persona-form-btns">
                  <button type="button" class="btn btn-sm persona-compact-btn" @click="cancelAddRule">
                    取消
                  </button>
                  <button
                    type="submit"
                    class="btn btn-primary btn-sm persona-compact-btn"
                    :disabled="savingRule || !addDraft.rule.trim()"
                  >
                    保存规则
                  </button>
                </div>
              </div>
            </form>

            <div
              v-if="!addingRule && !(overview?.profileItems && overview.profileItems.length > 0)"
              class="empty-state"
              style="min-height: 240px"
            >
              <div class="meta-line">暂无长期画像规则，可从左侧待确认习惯采纳或点击右上角新增规则。</div>
            </div>
            <template v-else-if="overview?.profileItems && overview.profileItems.length > 0">
              <div class="persona-rules-filter-wrap">
                <div class="persona-rules-filter-bar">
                  <div class="search-box persona-rule-search-box">
                    <span class="search-icon"><LineIcon name="search" :size="14" /></span>
                    <input
                      v-model="ruleSearchQuery"
                      class="input persona-rule-search-input"
                      :class="{ 'has-clear': Boolean(ruleSearchQuery) }"
                      placeholder="搜索规则、场景、禁忌或作用域..."
                      @keydown.escape="clearRuleFilters"
                    />
                    <button
                      v-if="ruleSearchQuery"
                      type="button"
                      class="search-clear-btn"
                      title="清空搜索"
                      @click="ruleSearchQuery = ''"
                    >
                      <LineIcon name="x" :size="12" />
                    </button>
                  </div>
                  <select
                    v-model="ruleScopeFilter"
                    class="select persona-rule-scope-select"
                    aria-label="按作用域筛选规则"
                  >
                    <option value="">全部作用域</option>
                    <option v-for="sc in availableRuleScopes" :key="sc.value" :value="sc.value">
                      {{ sc.label }}
                    </option>
                  </select>
                  <button
                    type="button"
                    class="btn btn-sm persona-pinned-toggle"
                    :class="{ 'btn-primary': ruleOnlyPinned }"
                    data-tip="仅查看常驻置顶规则"
                    @click="ruleOnlyPinned = !ruleOnlyPinned"
                  >
                    常驻
                  </button>
                </div>
                <div v-if="hasActiveRuleFilter" class="persona-filter-status">
                  <span>匹配 {{ filteredProfileItems.length }} / {{ overview.profileItems.length }} 条</span>
                  <button type="button" class="link-action-btn" @click="clearRuleFilters">
                    清除筛选
                  </button>
                </div>
              </div>

              <div v-if="groupedProfileSections.length === 0" class="empty-state" style="min-height: 200px">
                <div class="meta-line">未找到匹配的长期画像规则</div>
                <button type="button" class="btn btn-sm" @click="clearRuleFilters">清除筛选</button>
              </div>
              <div
                v-for="section in groupedProfileSections"
                :key="section.key"
                class="persona-rule-group"
              >
                <div class="persona-rule-group-head">
                  <span>{{ section.label }}</span>
                  <span class="meta-line" style="margin-top: 0">{{ section.items.length }} 条</span>
                </div>
                <div class="persona-card-list">
                  <div
                    v-for="item in section.items"
                    :id="`persona-item-${item.id}`"
                    :key="item.id"
                    class="persona-item-card persona-rule-card"
                    :class="{
                      'is-pinned': item.pinned,
                      'is-highlighted': highlightedItemId === item.id,
                      'is-editing': editingRuleId === item.id
                    }"
                  >
                    <form
                      v-if="editingRuleId === item.id"
                      class="persona-rule-form persona-rule-form-inline"
                      @submit.prevent="saveRuleForm('edit')"
                      @keydown="handleRuleFormKeydown($event, 'edit')"
                    >
                      <div class="persona-form-row-2">
                        <select v-model="editDraft.dimension" class="select persona-form-select">
                          <option v-for="opt in DIMENSION_OPTIONS" :key="opt.value" :value="opt.value">
                            {{ opt.label }}
                          </option>
                        </select>
                        <div class="persona-form-scope-wrap">
                          <select v-model="editDraft.scopePreset" class="select persona-form-select">
                            <option v-for="opt in SCOPE_OPTIONS" :key="opt.value" :value="opt.value">
                              {{ opt.label }}
                            </option>
                          </select>
                          <input
                            v-if="editDraft.scopePreset === '__custom__'"
                            v-model="editDraft.customScope"
                            class="input input-compact"
                            placeholder="如 stack:electron"
                          />
                        </div>
                      </div>
                      <input
                        ref="editRuleInputRef"
                        v-model="editDraft.rule"
                        class="input input-compact"
                        placeholder="规则正文 *（必填，简洁可执行的开发习惯）"
                      />
                      <div class="persona-form-row-2">
                        <input
                          v-model="editDraft.when"
                          class="input input-compact"
                          placeholder="触发条件（可选，如：设计按钮文案时）"
                        />
                        <input
                          v-model="editDraft.dont"
                          class="input input-compact"
                          placeholder="明确反例（可选，如：禁冗长说明）"
                        />
                      </div>
                      <div class="persona-form-footer">
                        <label class="persona-pin-check">
                          <input v-model="editDraft.pinned" type="checkbox" />
                          <span>常驻置顶</span>
                        </label>
                        <div class="persona-form-btns">
                          <button type="button" class="btn btn-sm persona-compact-btn" @click="cancelEditRule">
                            取消
                          </button>
                          <button
                            type="submit"
                            class="btn btn-primary btn-sm persona-compact-btn"
                            :disabled="savingRule || !editDraft.rule.trim()"
                          >
                            保存规则
                          </button>
                        </div>
                      </div>
                    </form>
                    <template v-else>
                      <div class="persona-item-top persona-rule-top">
                        <div class="persona-rule-tags">
                          <span class="tag-pill">{{ formatScopeLabel(item.scope) }}</span>
                          <span v-if="item.when" class="badge persona-when-badge" :title="item.when">{{ item.when }}</span>
                          <span
                            v-if="item.inL0 && !item.pinned"
                            class="badge persona-l0-badge"
                            data-tip="全局高频规则，已自动纳入 AGENTS.md 常驻同步"
                          >
                            常驻
                          </span>
                        </div>
                        <div class="persona-rule-card-actions">
                          <span class="persona-hit-count">命中 {{ item.hits }}</span>
                          <button
                            type="button"
                            class="btn btn-sm persona-pin-btn"
                            :class="{ 'btn-primary': item.pinned }"
                            :data-tip="
                              item.pinned
                                ? '已锁定在 AGENTS.md 常驻同步，点击取消置顶'
                                : '置顶后将直接写入 AGENTS.md 常驻同步'
                            "
                            @click="togglePinRule(item.id)"
                          >
                            {{ item.pinned ? '已置顶' : '置顶' }}
                          </button>
                          <button
                            type="button"
                            class="btn btn-sm btn-icon-only persona-card-icon-btn"
                            data-tip="编辑该条规则"
                            @click="startEditRule(item)"
                          >
                            <LineIcon name="edit" :size="12" />
                          </button>
                          <button
                            type="button"
                            class="btn btn-sm btn-icon-only persona-card-icon-btn"
                            data-tip="删除该条习惯规则"
                            @click="removeProfileRule(item.id)"
                          >
                            <LineIcon name="trash" :size="12" />
                          </button>
                        </div>
                      </div>
                      <div class="persona-item-rule">{{ item.rule }}</div>
                      <div v-if="item.dont || item.noteRef" class="persona-rule-foot">
                        <span v-if="item.dont" class="persona-rule-dont">禁：{{ item.dont }}</span>
                        <button
                          v-if="item.noteRef"
                          type="button"
                          class="knowledge-jump-pill persona-note-pill"
                          data-tip="点击查看完整经验笔记"
                          @click="emit('jump-note', item.noteRef)"
                        >
                          <span>{{ item.noteRef }} →</span>
                        </button>
                      </div>
                    </template>
                  </div>
                </div>
              </div>
            </template>
          </div>

          <!-- 视图 2：AI 视角动态路由模拟器 -->
          <div v-else-if="rightViewMode === 'ai'" class="persona-ai-sim">
            <div class="persona-sim-bar">
              <input
                v-model="simIntent"
                class="input"
                placeholder="模拟提问场景（如：写一个可折叠日志列表并提交 git...）"
                @input="scheduleAiSimPreview"
              />
              <span class="tip-anchor" data-tip="可选模拟目标项目，触发技术栈专项规则">
                <select v-model="simCwd" class="toolbar-select" @change="refreshAiSimPreview">
                  <option value="">通用环境（不限项目）</option>
                  <option v-for="repo in localGitRepos" :key="repo.path" :value="repo.path">
                    {{ repo.name }}
                  </option>
                </select>
              </span>
            </div>

            <div class="persona-sim-block">
              <div class="persona-sim-head">
                <strong>常驻底线层 · L0 Charter（每次启动会话必带）</strong>
                <span class="badge">
                  {{ l0Preview?.l0Count || 0 }} 条规则 · 约 {{ l0Preview?.estimatedTokens || 0 }} tokens
                </span>
              </div>
              <pre class="persona-trace-pre">{{ l0Preview?.promptBlock || '（暂无常驻底线规则）' }}</pre>
            </div>

            <div class="persona-sim-block">
              <div class="persona-sim-head">
                <strong>任务动态召回层 · L1 Routed（仅按当前提问与项目过滤注入）</strong>
                <span class="badge">
                  匹配域：{{ (l1Preview?.matchedDomains || []).join(', ') || '通用' }}
                  <template v-if="l1Preview?.matchedStacks?.length">
                    · 栈：{{ l1Preview.matchedStacks.join(', ') }}
                  </template>
                  · 约 {{ l1Preview?.estimatedTokens || 0 }} tokens
                </span>
              </div>
              <pre class="persona-trace-pre">{{ l1Preview?.promptBlock || '（暂无匹配的动态规则）' }}</pre>
            </div>
          </div>

          <!-- 视图 3：白盒 Markdown 原始编辑 -->
          <div v-else class="persona-raw-wrap">
            <textarea v-model="profileMarkdownDraft" class="textarea persona-raw-textarea" />
            <div class="persona-raw-footer">
              <span class="meta-line" style="margin-top: 0">
                删改任意一行后保存即可立即更新常驻与动态画像
              </span>
              <button type="button" class="btn btn-primary btn-sm" :disabled="savingMd" @click="saveProfileMd">
                保存 PROFILE.md
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>

  </div>
</template>

<script setup lang="ts">
/**
 * 双核白盒开发者画像控制中心：
 * - 管理学习总开关、自动/半自动模式、专属网关提炼模型与忽略项目名单
 * - 展示待提炼队列、网关报错排障告警与白盒 Markdown（PROFILE.md / OBSERVATIONS.md）直编
 */
import type {
  AiGatewayConfig,
  CompiledPersonaContext,
  DiscoveredGitRepo,
  GatewayModelInfo,
  PersonaDimension,
  PersonaGatewayErrorCode,
  PersonaOverview,
  PersonaProfileItem,
  PersonaReflectionTrace,
  PersonaSignalKind,
  UpsertPersonaRulePayload
} from "@myvibe/core";
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useActiveDomListeners } from "../composables/useActiveDomListeners.js";
import { runWithErrorToast } from "../utils/errorToast.js";
import { toIpcPlain } from "../utils/ipcPlain.js";
import { openGlobalLightbox } from "../utils/lightboxBus.js";
import {
  findModelShortName,
  formatModelShortLabel,
  formatReasoningLevel,
  resolveEffectiveModelEffort
} from "../utils/modelFormat.js";
import {
  getCachedGatewayCatalog,
  getCachedPersonaOverview,
  setCachedPersonaOverview,
  warmGatewayCatalog,
  warmPersonaOverview
} from "../utils/workbenchSwrStore.js";
import { getUiSessionState, patchUiSessionState } from "../utils/uiSessionStore.js";
import PaneResizer from "./common/PaneResizer.vue";
import LineIcon from "./icons/LineIcon.vue";

const isElectron = window.myvibe.isElectron !== false;

const props = defineProps<{
  focusJump?: { itemId: string; tab: "rules" | "candidates"; seq: number } | null;
}>();

const emit = defineEmits<{
  (e: "notify", msg: string, isError?: boolean): void;
  (e: "refresh-status"): void;
  (e: "jump-ai"): void;
  (e: "jump-note", id: string): void;
  (e: "jump-agents", agentId?: string): void;
}>();

const notify = (msg: string, isError = false) => emit("notify", msg, isError);

// SWR 首帧：画像总览与网关模型直接取缓存，顶部模型下拉不再闪空
const initialOverview = getCachedPersonaOverview();
const initialGatewayCatalog = getCachedGatewayCatalog();
const overview = ref<PersonaOverview | null>(initialOverview);
const aiConfig = ref<AiGatewayConfig | null>(null);
const textModels = ref<GatewayModelInfo[]>(initialGatewayCatalog?.ok ? initialGatewayCatalog.models : []);
const localReflectionModel = ref("");
const localPersonaEffort = ref("");

const effectivePersonaModelId = computed(
  () => localReflectionModel.value || aiConfig.value?.defaultTextModel || ""
);
const activePersonaModelObj = computed(
  () => textModels.value.find((m) => m.id === effectivePersonaModelId.value) || null
);

watch(
  [() => overview.value?.config.reflectionModel, activePersonaModelObj, aiConfig],
  ([cfgModel, modelObj, cfg]) => {
    if (cfgModel !== undefined) {
      localReflectionModel.value = cfgModel || "";
    }
    localPersonaEffort.value = resolveEffectiveModelEffort(modelObj, cfg);
  },
  { immediate: true, deep: true }
);
const savedPersonaState = getUiSessionState().persona;
const leftTab = ref<"candidates" | "inbox" | "excluded">(savedPersonaState?.leftTab || "candidates");
const rightViewMode = ref<"rules" | "ai" | "markdown">(savedPersonaState?.rightViewMode || "rules");

watch([leftTab, rightViewMode], ([lt, rvm]) => {
  patchUiSessionState({ persona: { leftTab: lt, rightViewMode: rvm } });
});
const obsRawEdit = ref(false);
const profileMarkdownDraft = ref(initialOverview?.profileMarkdown ?? "");
const obsMarkdownDraft = ref(initialOverview?.observationsMarkdown ?? "");
const simIntent = ref("写一个向下展开的可折叠日志分组列表，并写测试脱敏密钥且提交 Git");
const simCwd = ref("");
const l0Preview = ref<CompiledPersonaContext | null>(null);
const l1Preview = ref<CompiledPersonaContext | null>(null);
let simDebounceTimer: number | undefined;
const savingMd = ref(false);
const reflecting = ref(false);
const scanningGit = ref(false);
const syncingSessions = ref(false);
const addingRule = ref(false);
const editingRuleId = ref("");
const savingRule = ref(false);
const addRuleInputRef = ref<HTMLInputElement | null>(null);
const editRuleInputRef = ref<HTMLInputElement | HTMLInputElement[] | null>(null);

interface RuleFormDraft {
  dimension: PersonaDimension;
  scopePreset: string;
  customScope: string;
  rule: string;
  when: string;
  dont: string;
  pinned: boolean;
}

const DIMENSION_OPTIONS: Array<{ value: PersonaDimension; label: string }> = [
  { value: "communication", label: "沟通与输出风格" },
  { value: "stack", label: "技术与工具栈" },
  { value: "workflow", label: "工作流与工程习惯" },
  { value: "anti_patterns", label: "高频雷区与禁忌" }
];

const SCOPE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "global", label: "全局通用" },
  { value: "domain:ui", label: "界面交互 (ui)" },
  { value: "domain:git", label: "Git 流程 (git)" },
  { value: "domain:code", label: "编码规范 (code)" },
  { value: "domain:arch", label: "架构与模型 (arch)" },
  { value: "domain:test", label: "测试验收 (test)" },
  { value: "domain:docs", label: "文档撰写 (docs)" },
  { value: "stack:vue3", label: "技术栈 · vue3" },
  { value: "stack:pnpm", label: "技术栈 · pnpm" },
  { value: "stack:uniapp", label: "技术栈 · uniapp" },
  { value: "__custom__", label: "自定义作用域…" }
];

const PRESET_SCOPE_SET = new Set(
  SCOPE_OPTIONS.filter((o) => o.value !== "__custom__").map((o) => o.value)
);

function createRuleDraft(seed?: Partial<PersonaProfileItem>): RuleFormDraft {
  const rawScope = (seed?.scope || "global").trim() || "global";
  const isPreset = PRESET_SCOPE_SET.has(rawScope);
  return {
    dimension: seed?.dimension || "workflow",
    scopePreset: isPreset ? rawScope : "__custom__",
    customScope: isPreset ? "" : rawScope,
    rule: seed?.rule || "",
    when: seed?.when || "",
    dont: seed?.dont || "",
    pinned: Boolean(seed?.pinned)
  };
}

const addDraft = reactive<RuleFormDraft>(createRuleDraft());
const editDraft = reactive<RuleFormDraft>(createRuleDraft());
const excludePathDraft = ref("");
const webGitInputOpen = ref(false);
const webGitPathDraft = ref("");
const localGitRepos = ref<DiscoveredGitRepo[]>([]);
const repoPopoverOpen = ref(false);
const repoPopoverWrapRef = ref<HTMLElement | null>(null);
const liveTrace = ref<PersonaReflectionTrace | null>(null);
const traceOpen = ref(false);
const traceTab = ref<"output" | "prompt">("output");
const reflectElapsedMs = ref(0);
const highlightedItemId = ref("");
let reflectClockTimer: number | undefined;
let highlightTimer: number | undefined;

const syncedRuleLabel = computed(() => {
  const synced = (overview.value?.syncedRuleFiles || []).filter((f) => f.synced);
  if (synced.length === 0) return "";
  if (synced.length > 1) return `已同步 ${synced.length} 端`;
  const match = synced[0].label.match(/\(([^)]+)\)/);
  return `已同步 ${match ? match[1] : synced[0].label}`;
});

function jumpToSyncedAgent() {
  const synced = (overview.value?.syncedRuleFiles || []).filter((f) => f.synced);
  const firstPath = (synced[0]?.path || "").replace(/\\/g, "/").toLowerCase();
  let agentId: string | undefined;
  if (firstPath.includes("plugins/myvibe")) {
    agentId = "antigravity-plugin";
  } else if (firstPath.includes("/.gemini/")) {
    agentId = "gemini-global";
  } else if (firstPath.includes("/.dsh/")) {
    agentId = "deepseek-harness";
  } else if (firstPath.includes("/.claude/")) {
    agentId = "claude-code";
  }
  emit("jump-agents", agentId);
}

const headerBadgeTip = computed(() => {
  const synced = (overview.value?.syncedRuleFiles || []).filter((f) => f.synced);
  if (synced.length === 0) {
    return "常驻层每次对话自动生效，扩展规则按任务场景与技术栈动态召回";
  }
  return `已热同步至：${synced.map((f) => f.label).join(" / ")}`;
});

const unexcludedGitRepos = computed(() => {
  const excludedSet = new Set(
    (overview.value?.config.excludedWorkspaces || []).map((p) => p.toLowerCase())
  );
  return localGitRepos.value.filter((r) => !excludedSet.has(r.path.toLowerCase()));
});

const activeTrace = computed<PersonaReflectionTrace | null>(
  () => liveTrace.value || overview.value?.lastTrace || null
);

const traceElapsedText = computed(() => {
  const ms = reflecting.value ? Math.max(reflectElapsedMs.value, activeTrace.value?.latencyMs || 0) : activeTrace.value?.latencyMs || 0;
  return `${(ms / 1000).toFixed(1)}s`;
});

const tracePhaseLabel = computed(() => {
  const t = activeTrace.value;
  if (!t) return "";
  if (t.status === "failed" || t.phase === "error") return "提炼异常";
  if (t.status === "succeeded" || t.phase === "done") return "提炼完成";
  const map: Record<string, string> = {
    preparing: "准备上下文中…",
    thinking: "正在思考思维链…",
    generating: "正在生成 JSON…",
    applying: "正在写入画像…"
  };
  return map[t.phase] || "提炼中…";
});

function formatTraceTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function openLatestTracePrompt() {
  traceOpen.value = true;
  traceTab.value = "prompt";
}

const reflectingButtonLabel = computed(() => {
  const sec = `${(reflectElapsedMs.value / 1000).toFixed(1)}s`;
  const ph = activeTrace.value?.phase;
  if (ph === "thinking") return `思考中 ${sec}…`;
  if (ph === "generating") return `生成中 ${sec}…`;
  if (ph === "applying") return `写入中 ${sec}…`;
  return `提炼中 ${sec}…`;
});

function getAttachmentUrl(fileName: string): string {
  return window.myvibe.getPersonaAttachmentUrl(fileName);
}

function openAttachmentPreview(names: string[], startIndex = 0) {
  if (!names || names.length === 0) return;
  const items = names.map((name) => {
    const ext = name.includes(".") ? name.split(".").pop()?.toUpperCase() : "";
    return {
      src: getAttachmentUrl(name),
      title: name,
      sub: ext ? `${ext} 图片` : "对话截图"
    };
  });
  openGlobalLightbox(items, startIndex);
}

const ruleSearchQuery = ref("");
const ruleScopeFilter = ref("");
const ruleOnlyPinned = ref(false);

const PROFILE_SECTION_DEFS: ReadonlyArray<{ key: PersonaDimension; label: string }> = [
  { key: "anti_patterns", label: "避坑雷区与硬性禁止" },
  { key: "communication", label: "沟通输出与交互审美" },
  { key: "workflow", label: "工程工作流与协作" },
  { key: "stack", label: "技术栈与工具链" }
];

const DIMENSION_LABEL_BY_KEY: Record<PersonaDimension, string> = {
  anti_patterns: "避坑雷区与硬性禁止",
  communication: "沟通输出与交互审美",
  workflow: "工程工作流与协作",
  stack: "技术栈与工具链"
};

const availableRuleScopes = computed(() => {
  const items = overview.value?.profileItems || [];
  const scopeSet = new Set<string>();
  for (const item of items) {
    scopeSet.add((item.scope || "global").trim() || "global");
  }
  return [...scopeSet]
    .sort((a, b) => {
      if (a === "global") return -1;
      if (b === "global") return 1;
      return a.localeCompare(b);
    })
    .map((val) => ({ value: val, label: formatScopeLabel(val) }));
});

const hasActiveRuleFilter = computed(() =>
  Boolean(ruleSearchQuery.value.trim() || ruleScopeFilter.value || ruleOnlyPinned.value)
);

function clearRuleFilters() {
  ruleSearchQuery.value = "";
  ruleScopeFilter.value = "";
  ruleOnlyPinned.value = false;
}

const filteredProfileItems = computed(() => {
  const items = overview.value?.profileItems || [];
  const terms = ruleSearchQuery.value
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const targetScope = ruleScopeFilter.value;
  const onlyPinned = ruleOnlyPinned.value;

  return items.filter((item) => {
    if (onlyPinned && !item.pinned) return false;
    const itemScope = (item.scope || "global").trim() || "global";
    if (targetScope && itemScope !== targetScope) return false;
    if (terms.length === 0) return true;

    const hay = [
      item.rule,
      item.when || "",
      item.dont || "",
      itemScope,
      formatScopeLabel(itemScope),
      item.noteRef || "",
      DIMENSION_LABEL_BY_KEY[item.dimension] || "",
      item.pinned ? "置顶 常驻 pinned" : item.inL0 ? "常驻 l0" : ""
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => hay.includes(term));
  });
});

const groupedProfileSections = computed(() => {
  const items = filteredProfileItems.value;
  return PROFILE_SECTION_DEFS.map((d) => ({
    ...d,
    items: items
      .filter((i) => i.dimension === d.key)
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.hits || 1) - (a.hits || 1))
  })).filter((s) => s.items.length > 0);
});

function formatScopeLabel(scope: string): string {
  const s = (scope || "global").trim();
  if (s === "global") return "全局";
  if (s.startsWith("domain:")) {
    const map: Record<string, string> = {
      ui: "域:界面交互",
      git: "域:Git流程",
      test: "域:测试验收",
      code: "域:编码规范",
      docs: "域:文档撰写",
      arch: "域:架构安全"
    };
    return map[s.slice(7)] || s;
  }
  return s;
}

async function refreshAiSimPreview() {
  try {
    const [l0, l1] = await Promise.all([
      window.myvibe.compilePersonaPreview(toIpcPlain({ mode: "l0" })),
      window.myvibe.compilePersonaPreview(
        toIpcPlain({
          intent: simIntent.value,
          cwd: simCwd.value || undefined,
          mode: "contextual"
        })
      )
    ]);
    l0Preview.value = l0;
    l1Preview.value = l1;
  } catch {
    // 忽略预览编译异常
  }
}

function scheduleAiSimPreview() {
  if (simDebounceTimer) window.clearTimeout(simDebounceTimer);
  simDebounceTimer = window.setTimeout(() => {
    void refreshAiSimPreview();
  }, 180);
}

function switchToAiView() {
  rightViewMode.value = "ai";
  void refreshAiSimPreview();
}

async function togglePinRule(itemId: string) {
  const ov = await runWithErrorToast(notify, () =>
    window.myvibe.togglePersonaRulePin(itemId)
  );
  if (ov) {
    syncDrafts(ov);
    emit("refresh-status");
    void refreshAiSimPreview();
  }
}

async function removeProfileRule(itemId: string) {
  const ov = await runWithErrorToast(notify, () =>
    window.myvibe.deletePersonaProfileRule(itemId)
  );
  if (ov) {
    if (editingRuleId.value === itemId) editingRuleId.value = "";
    syncDrafts(ov);
    emit("refresh-status");
    void refreshAiSimPreview();
    notify("已删除该条画像规则并同步规则文件");
  }
}

function resolveDraftScope(draft: RuleFormDraft): string {
  if (draft.scopePreset !== "__custom__") return draft.scopePreset || "global";
  return draft.customScope.trim() || "global";
}

function toggleAddRuleForm() {
  if (addingRule.value && rightViewMode.value === "rules") {
    addingRule.value = false;
    return;
  }
  Object.assign(addDraft, createRuleDraft());
  editingRuleId.value = "";
  addingRule.value = true;
  rightViewMode.value = "rules";
  void nextTick(() => {
    addRuleInputRef.value?.focus();
  });
}

function cancelAddRule() {
  addingRule.value = false;
}

function startEditRule(item: PersonaProfileItem) {
  addingRule.value = false;
  editingRuleId.value = item.id;
  Object.assign(editDraft, createRuleDraft(item));
  void nextTick(() => {
    const el = Array.isArray(editRuleInputRef.value)
      ? editRuleInputRef.value[0]
      : editRuleInputRef.value;
    el?.focus();
  });
}

function cancelEditRule() {
  editingRuleId.value = "";
}

async function saveRuleForm(mode: "add" | "edit") {
  if (savingRule.value) return;
  const draft = mode === "add" ? addDraft : editDraft;
  const cleanRule = draft.rule.trim();
  if (!cleanRule) {
    notify("请填写规则正文", true);
    return;
  }
  if (mode === "edit" && !editingRuleId.value) return;

  const payload: UpsertPersonaRulePayload = {
    ...(mode === "edit" ? { id: editingRuleId.value } : {}),
    dimension: draft.dimension,
    scope: resolveDraftScope(draft),
    rule: cleanRule,
    when: draft.when.trim(),
    dont: draft.dont.trim(),
    pinned: draft.pinned
  };

  savingRule.value = true;
  try {
    const ov = await runWithErrorToast(notify, () =>
      window.myvibe.upsertPersonaRule(toIpcPlain(payload))
    );
    if (!ov) return;
    syncDrafts(ov);
    if (mode === "add") {
      addingRule.value = false;
      Object.assign(addDraft, createRuleDraft());
      notify("已新增画像规则并同步各端");
    } else {
      editingRuleId.value = "";
      notify("已更新画像规则并同步各端");
    }
    emit("refresh-status");
    await refreshAiSimPreview();
  } finally {
    savingRule.value = false;
  }
}

function handleRuleFormKeydown(e: KeyboardEvent, mode: "add" | "edit") {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    if (mode === "add") cancelAddRule();
    else cancelEditRule();
    return;
  }
  const mod = e.ctrlKey || e.metaKey;
  if (mod && (e.key === "Enter" || e.key.toLowerCase() === "s")) {
    e.preventDefault();
    e.stopPropagation();
    void saveRuleForm(mode);
  }
}

function formatSourceAgent(agent?: string): string {
  const key = (agent || "").trim().toLowerCase();
  const map: Record<string, string> = {
    "deepseek-harness": "DSH",
    "claude-code": "Claude",
    workbuddy: "WorkBuddy",
    antigravity: "Antigravity"
  };
  return map[key] || agent || "";
}

async function syncSessionsSilent() {
  if (syncingSessions.value) return;
  syncingSessions.value = true;
  try {
    const report = await window.myvibe.syncPersonaAgentSessions();
    if (report && report.importedTurns > 0) {
      await reload();
      emit("refresh-status");
    }
  } catch {
    // 静默采集失败不阻塞页面展示
  } finally {
    syncingSessions.value = false;
  }
}

async function syncSessionsManual() {
  if (syncingSessions.value) return;
  syncingSessions.value = true;
  try {
    const report = await runWithErrorToast(notify, () =>
      window.myvibe.syncPersonaAgentSessions()
    );
    if (!report) return;
    if (report.importedTurns > 0) {
      await reload();
      emit("refresh-status");
      notify(`已扫描 ${report.scannedFiles} 个会话文件，新增 ${report.importedTurns} 轮`);
    } else {
      notify("会话已是最新，暂无新增");
    }
  } finally {
    syncingSessions.value = false;
  }
}

function syncDrafts(ov: PersonaOverview) {
  overview.value = ov;
  setCachedPersonaOverview(ov);
  profileMarkdownDraft.value = ov.profileMarkdown;
  obsMarkdownDraft.value = ov.observationsMarkdown;
}

function formatDimension(dim: PersonaDimension): string {
  const map: Record<PersonaDimension, string> = {
    communication: "沟通输出",
    stack: "技术工具栈",
    workflow: "工程工作流",
    anti_patterns: "避坑雷区"
  };
  return map[dim] || dim;
}

function formatSignalType(kind: PersonaSignalKind): string {
  const map: Record<PersonaSignalKind, string> = {
    correction: "显式纠偏",
    choice: "方案选型",
    workflow: "流程偏好",
    ui_taste: "审美偏好",
    edit_diff: "改稿差异",
    git_scan: "Git 导入",
    dialogue_turn: "对话流"
  };
  return map[kind] || kind;
}

function formatGatewayErrorCode(code: PersonaGatewayErrorCode): string {
  const map: Record<PersonaGatewayErrorCode, string> = {
    NONE: "正常",
    CONNECTION_FAILED: "网关未连接/超时",
    AUTH_INVALID: "API Key 鉴权失败",
    QUOTA_EXCEEDED: "模型额度不足/限流",
    MODEL_UNAVAILABLE: "模型离线/不可用",
    PARSE_ERROR: "提炼结果格式解析失败",
    UNKNOWN_ERROR: "未知错误"
  };
  return map[code] || code;
}

async function reload() {
  const [ov, cfg, repos] = await Promise.all([
    runWithErrorToast(notify, () => warmPersonaOverview({ forceRefresh: true })),
    window.myvibe.getAiConfig().catch(() => null),
    window.myvibe.listLocalGitRepos().catch(() => [])
  ]);
  if (ov) syncDrafts(ov);
  if (cfg) aiConfig.value = cfg;
  if (Array.isArray(repos)) {
    localGitRepos.value = repos;
    if (!simCwd.value && repos.length > 0) {
      const preferred = repos.find((r) => r.name.toLowerCase() === "myvibe") || repos[0];
      simCwd.value = preferred.path;
    }
  }
  void refreshAiSimPreview();
  void warmGatewayCatalog()
    .then((cat) => {
      if (cat?.ok) textModels.value = cat.models;
    })
    .catch(() => {});
}

async function patchConfig(patch: Record<string, unknown>, okMsg?: string) {
  const ov = await runWithErrorToast(notify, () =>
    window.myvibe.savePersonaConfig(toIpcPlain(patch))
  );
  if (!ov) return;
  syncDrafts(ov);
  emit("refresh-status");
  if (okMsg) notify(okMsg);
}

async function toggleCaptureEnabled() {
  const current = overview.value?.config.enabled ?? true;
  await patchConfig(
    { enabled: !current },
    !current ? "已开启潜移默化开发画像记录" : "已关闭开发画像记录与注入"
  );
}

async function changeCaptureMode(mode: "auto" | "review") {
  await patchConfig({ enabled: true, mode }, mode === "auto" ? "已切换为自动跨会话晋升" : "已切换为半自动待确认模式");
}

async function changeReflectionModel(modelId: string) {
  localReflectionModel.value = modelId;
  await patchConfig(
    { reflectionModel: modelId },
    modelId ? `已切换画像分析模型：${findModelShortName(modelId, textModels.value)}` : "画像分析已设为跟随默认文本"
  );
}

async function changePersonaEffort(level: string) {
  const modelId = activePersonaModelObj.value?.id;
  if (!modelId) return;
  localPersonaEffort.value = level;
  if (aiConfig.value) {
    aiConfig.value = {
      ...aiConfig.value,
      modelReasoningEfforts: { ...(aiConfig.value.modelReasoningEfforts || {}), [modelId]: level }
    };
  }
  const saved = await runWithErrorToast(notify, () =>
    window.myvibe.saveAiConfig(toIpcPlain({ modelReasoningEfforts: { [modelId]: level } }))
  );
  if (saved) {
    aiConfig.value = saved;
    localPersonaEffort.value = resolveEffectiveModelEffort(activePersonaModelObj.value, saved);
    notify(`已保留画像模型思考强度：${formatReasoningLevel(localPersonaEffort.value)}`);
  }
}

function stopReflectTimer() {
  if (reflectClockTimer) {
    window.clearInterval(reflectClockTimer);
    reflectClockTimer = undefined;
  }
}

async function triggerReflectNow() {
  if (reflecting.value) return;
  reflecting.value = true;
  liveTrace.value = null;
  traceTab.value = "output";
  traceOpen.value = true;
  reflectElapsedMs.value = 0;
  const startedAt = Date.now();
  stopReflectTimer();
  reflectClockTimer = window.setInterval(() => {
    reflectElapsedMs.value = Date.now() - startedAt;
  }, 100);

  try {
    const res = await runWithErrorToast(notify, () =>
      window.myvibe.reflectPersonaNow(toIpcPlain({ force: true }))
    );
    await reload();
    emit("refresh-status");
    if (!res) return;
    if (res.trace) liveTrace.value = res.trace;
    if (!res.ok) {
      notify(res.errorMessage || "画像提炼失败", true);
      return;
    }
    if (res.reflectedCount === 0) {
      notify("待提炼队列为空，暂无需要归纳的记录");
    } else {
      notify(
        `提炼完成（${res.model} · ${(res.latencyMs / 1000).toFixed(1)}s）：采纳 ${res.promotedCount} 条 · 待确认 ${res.observedCount} 条 · 滤噪 ${res.ignoredCount} 条`
      );
    }
  } finally {
    stopReflectTimer();
    reflecting.value = false;
    liveTrace.value = null;
  }
}

async function copyTraceForAi() {
  const t = activeTrace.value;
  if (!t) return;
  const sections = [
    `# 画像提炼追踪报告`,
    `- 模型：${t.model || "默认"}${t.reasoningEffort ? ` (${t.reasoningEffort})` : ""}`,
    `- 耗时：${(t.latencyMs / 1000).toFixed(2)}s · 状态：${t.status}`,
    "",
    "## System Prompt",
    "```text",
    t.systemPrompt,
    "```",
    "",
    "## User Prompt（输入对话与已有画像）",
    "```text",
    t.userPrompt || "(空)",
    "```",
    "",
    "## 模型思考过程（思维链）",
    "```text",
    t.reasoningContent || "(未返回独立思维链)",
    "```",
    "",
    "## 模型正式输出",
    "```json",
    t.rawOutput || "(无)",
    "```"
  ];
  try {
    await navigator.clipboard.writeText(sections.join("\n"));
    notify("已复制完整思考过程与提示词，可直接发给 AI 优化");
  } catch {
    notify("写入剪贴板失败，请手动选中复制", true);
  }
}

async function toggleRepoPopover() {
  if (scanningGit.value) return;
  const next = !repoPopoverOpen.value;
  repoPopoverOpen.value = next;
  if (next) {
    try {
      localGitRepos.value = await window.myvibe.listLocalGitRepos();
    } catch {
      // 忽略自动发现异常
    }
  }
}

async function scanSelectedRepo(dirPath: string) {
  repoPopoverOpen.value = false;
  await runGitScan(dirPath);
}

async function runGitScan(dirPath: string) {
  scanningGit.value = true;
  try {
    const res = await runWithErrorToast(notify, () => window.myvibe.scanGitRepoHabits(dirPath));
    await reload();
    emit("refresh-status");
    if (res) {
      notify(
        `已扫描 ${res.scannedCommits} 条提交并写入 ${res.queuedSignals} 条线索，可点击「立即提炼」`
      );
      if (res.queuedSignals > 0) leftTab.value = "inbox";
    }
  } finally {
    scanningGit.value = false;
  }
}

async function pickOtherGitRepo() {
  repoPopoverOpen.value = false;
  if (!isElectron) {
    webGitInputOpen.value = !webGitInputOpen.value;
    return;
  }
  const dir = await runWithErrorToast(notify, () =>
    window.myvibe.pickDirectory("选择其他 Git 项目文件夹")
  );
  if (dir) await runGitScan(dir);
}

async function submitWebGitScan() {
  const dir = webGitPathDraft.value.trim();
  if (!dir) return;
  webGitInputOpen.value = false;
  await runGitScan(dir);
}

async function saveProfileMd() {
  savingMd.value = true;
  try {
    const ov = await runWithErrorToast(notify, () =>
      window.myvibe.savePersonaMarkdown("profile", profileMarkdownDraft.value)
    );
    if (ov) {
      syncDrafts(ov);
      rightViewMode.value = "rules";
      emit("refresh-status");
      void refreshAiSimPreview();
      notify("核心画像 PROFILE.md 已保存并生效");
    }
  } finally {
    savingMd.value = false;
  }
}

async function saveObsMd() {
  savingMd.value = true;
  try {
    const ov = await runWithErrorToast(notify, () =>
      window.myvibe.savePersonaMarkdown("observations", obsMarkdownDraft.value)
    );
    if (ov) {
      syncDrafts(ov);
      obsRawEdit.value = false;
      notify("观察候选池 OBSERVATIONS.md 已保存");
    }
  } finally {
    savingMd.value = false;
  }
}

async function promoteCandidate(id: string) {
  const ov = await runWithErrorToast(notify, () => window.myvibe.promotePersonaCandidate(id));
  if (ov) {
    syncDrafts(ov);
    emit("refresh-status");
    notify("已固化为核心开发者画像并同步常驻注入");
  }
}

async function removeCandidate(id: string) {
  const ov = await runWithErrorToast(notify, () => window.myvibe.deletePersonaCandidate(id));
  if (ov) {
    syncDrafts(ov);
    notify("已移除该观察候选");
  }
}

async function removeInboxItem(id: string) {
  const ov = await runWithErrorToast(notify, () => window.myvibe.deletePersonaInboxItem(id));
  if (ov) {
    syncDrafts(ov);
    emit("refresh-status");
  }
}

async function removeDialogueTurn(turnId: string) {
  const ov = await runWithErrorToast(notify, () => window.myvibe.deletePersonaTurn(turnId));
  if (ov) {
    syncDrafts(ov);
    emit("refresh-status");
  }
}

async function clearInboxAll() {
  const ov = await runWithErrorToast(notify, () => window.myvibe.clearPersonaInbox());
  if (ov) {
    syncDrafts(ov);
    emit("refresh-status");
    notify("已清空待提炼队列");
  }
}

async function pickExcludedDir() {
  const dir = await runWithErrorToast(notify, () =>
    window.myvibe.pickDirectory("选择要排除画像学习的目录")
  );
  if (dir) {
    excludePathDraft.value = dir;
    await addExcludedPath();
  }
}

async function addExcludedPath() {
  const p = excludePathDraft.value.trim();
  if (!p || !overview.value) return;
  const next = [...new Set([...overview.value.config.excludedWorkspaces, p])];
  excludePathDraft.value = "";
  await patchConfig({ excludedWorkspaces: next }, "已添加忽略目录");
}

async function removeExcludedPath(dir: string) {
  if (!overview.value) return;
  const next = overview.value.config.excludedWorkspaces.filter((d) => d !== dir);
  await patchConfig({ excludedWorkspaces: next }, "已取消忽略目录");
}

async function quickExcludeRepo(dirPath: string) {
  if (!overview.value) return;
  const next = [...new Set([...overview.value.config.excludedWorkspaces, dirPath])];
  await patchConfig({ excludedWorkspaces: next }, `已忽略项目：${dirPath}`);
}

async function openDataFolder() {
  await runWithErrorToast(notify, () => window.myvibe.openDataDir());
}

let stopPersonaWatch: (() => void) | undefined;
let stopReflectProgress: (() => void) | undefined;

function handleOutsideRepoPopover(e: MouseEvent) {
  if (!repoPopoverOpen.value) return;
  const wrap = repoPopoverWrapRef.value;
  if (wrap && !wrap.contains(e.target as Node)) {
    repoPopoverOpen.value = false;
  }
}

function onPersonaKeyDown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    if (rightViewMode.value === "markdown") {
      e.preventDefault();
      void saveProfileMd();
    } else if (leftTab.value === "candidates" && obsRawEdit.value) {
      e.preventDefault();
      void saveObsMd();
    }
  }
}

watch(
  () => props.focusJump?.seq,
  () => {
    const jump = props.focusJump;
    if (!jump) return;
    if (jump.tab === "candidates") {
      leftTab.value = "candidates";
      obsRawEdit.value = false;
    } else {
      rightViewMode.value = "rules";
      clearRuleFilters();
    }
    highlightedItemId.value = jump.itemId;
    if (highlightTimer) window.clearTimeout(highlightTimer);
    highlightTimer = window.setTimeout(() => {
      highlightedItemId.value = "";
    }, 2200);
    void nextTick(() => {
      document
        .getElementById(`persona-item-${jump.itemId}`)
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  },
  { immediate: true }
);

/** 原文编辑中（PROFILE.md / OBSERVATIONS.md）时禁止后台刷新覆盖草稿 */
function isEditingRawMarkdown(): boolean {
  return rightViewMode.value === "markdown" || obsRawEdit.value;
}

// 仅在本页活跃时监听全局键鼠：KeepAlive 后台页不再吞掉 Escape / Ctrl+S
useActiveDomListeners(() => {
  window.addEventListener("keydown", onPersonaKeyDown);
  document.addEventListener("mousedown", handleOutsideRepoPopover, true);
  return () => {
    window.removeEventListener("keydown", onPersonaKeyDown);
    document.removeEventListener("mousedown", handleOutsideRepoPopover, true);
  };
});

// 首次挂载时 onActivated 紧随 onMounted 触发，跳过以免重复拉取
let skipFirstActivation = true;

onMounted(() => {
  stopPersonaWatch = window.myvibe.onPersonaUpdated(() => {
    if (!isEditingRawMarkdown()) {
      void reload();
    }
  });
  stopReflectProgress = window.myvibe.onPersonaReflectProgress((trace) => {
    liveTrace.value = trace;
  });
  void reload();
  void syncSessionsSilent();
});

// KeepAlive 回到本页：静默刷新总览（原文编辑中跳过，避免覆盖草稿）
onActivated(() => {
  if (skipFirstActivation) {
    skipFirstActivation = false;
    return;
  }
  if (isEditingRawMarkdown()) return;
  void warmPersonaOverview({ forceRefresh: true })
    .then((ov) => {
      if (!isEditingRawMarkdown()) syncDrafts(ov);
    })
    .catch(() => {});
  void warmGatewayCatalog()
    .then((cat) => {
      if (cat?.ok) textModels.value = cat.models;
    })
    .catch(() => {});
});

onBeforeUnmount(() => {
  stopReflectTimer();
  if (simDebounceTimer) window.clearTimeout(simDebounceTimer);
  if (highlightTimer) window.clearTimeout(highlightTimer);
  stopPersonaWatch?.();
  stopReflectProgress?.();
});
</script>

<style scoped>
.persona-compact-btn,
.persona-head-btn {
  height: 28px;
  padding: 0 9px;
  font-size: 12px;
}

.persona-head-btn.btn-icon-only {
  width: 28px;
  padding: 0;
}

.persona-seg-group {
  height: 28px;
  padding: 2px;
  border-radius: 7px;
  flex-shrink: 0;
}

.persona-seg-group .seg-btn {
  height: 22px;
  padding: 0 8px;
  font-size: 11.5px;
}

.persona-pane-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
  flex-wrap: wrap;
}

@container (max-width: 640px) {
  .persona-pane-head {
    align-items: flex-start;
  }
  .persona-pane-title-group,
  .persona-head-actions {
    width: 100%;
    justify-content: space-between;
  }
}

.persona-rules-view {
  container-type: inline-size;
}

.persona-rules-filter-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.persona-rules-filter-bar {
  display: flex;
  align-items: center;
  gap: 6px;
}

.persona-rule-search-box {
  flex: 1;
  min-width: 0;
}

.persona-rule-search-box .search-icon {
  left: 9px;
}

.persona-rule-search-input {
  height: 30px !important;
  padding-left: 30px !important;
  font-size: 12px !important;
}

.persona-rule-scope-select {
  height: 30px;
  width: auto;
  max-width: 148px;
  flex: none;
  padding: 0 24px 0 8px;
  font-size: 12px;
}

.persona-pinned-toggle {
  height: 30px;
  padding: 0 10px;
  font-size: 12px;
  flex: none;
  white-space: nowrap;
}

.persona-filter-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--text-3);
  padding: 0 2px;
}

.persona-inbox-receipt {
  margin-top: 10px;
  padding: 10px 14px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  max-width: 360px;
  text-align: center;
}

@container (max-width: 480px) {
  .persona-rules-filter-bar {
    flex-wrap: wrap;
  }
  .persona-rule-search-box {
    flex: 1 0 100%;
  }
  .persona-rule-scope-select {
    flex: 1;
    max-width: none;
  }
}

.persona-rule-group-head {
  gap: 8px;
  white-space: nowrap;
}

.persona-rule-group-head > span:last-child {
  flex: none;
  white-space: nowrap;
}

.persona-item-top {
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.persona-rule-tags {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  min-height: 24px;
}

.persona-when-badge,
.persona-l0-badge {
  height: 22px;
  display: inline-flex;
  align-items: center;
  line-height: 1;
}

.persona-l0-badge {
  background: var(--ok-bg);
  border-color: var(--ok-border);
  color: var(--ok-text);
  font-weight: 600;
}

.persona-rule-card-actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  align-self: flex-start;
  min-height: 24px;
}

.persona-hit-count {
  font-size: 11.5px;
  color: var(--text-3);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  margin-right: 2px;
}

.persona-pin-btn {
  height: 24px !important;
  padding: 0 8px !important;
  font-size: 11.5px !important;
  line-height: 1 !important;
  border-radius: 6px !important;
}

.persona-card-icon-btn {
  width: 24px !important;
  height: 24px !important;
  min-width: 24px !important;
  padding: 0 !important;
  border-radius: 6px !important;
}

.persona-rule-foot {
  margin-top: 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 10px;
}

.persona-rule-foot .persona-rule-dont {
  margin-top: 0;
}

.persona-note-pill {
  height: 22px;
  padding: 0 8px;
  font-size: 11px;
  max-width: 100%;
  margin-left: auto;
}

.persona-note-pill > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@container (max-width: 430px) {
  .persona-form-row-2 {
    grid-template-columns: minmax(0, 1fr);
  }
}

.persona-agent-badge {
  background: var(--bg-canvas);
  border-color: var(--border-strong);
  color: var(--text-1);
  font-weight: 600;
}

.persona-rule-card.is-editing {
  border-color: var(--btn-ink);
  background: var(--bg-sidebar);
}

.persona-rule-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--bg-sidebar);
  border-color: var(--border-strong);
}

.persona-rule-form-inline {
  padding: 0;
  border: none;
  background: transparent;
}

.persona-form-row-2 {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
}

.persona-form-scope-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.persona-form-select {
  height: 30px;
  padding: 3px 8px;
  font-size: 12px;
}

.persona-form-scope-wrap .persona-form-select {
  flex: 1;
  min-width: 0;
}

.persona-form-scope-wrap .input-compact {
  flex: 1;
  min-width: 0;
}

.persona-form-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.persona-pin-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-2);
  cursor: pointer;
  user-select: none;
}

.persona-pin-check input {
  accent-color: var(--btn-ink);
  cursor: pointer;
}

.persona-form-btns {
  display: flex;
  align-items: center;
  gap: 6px;
}

.persona-trace-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.persona-trace-label-row > .persona-trace-label {
  flex: none;
  white-space: nowrap;
}

.persona-trace-summary-pill {
  display: block;
  min-width: 0;
  max-width: 100%;
  height: 20px;
  line-height: 18px;
  padding: 0 7px;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
