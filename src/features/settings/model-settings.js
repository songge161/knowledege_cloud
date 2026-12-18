import { api } from "../../shared/api.js";
import { esc, icon } from "../../shared/dom.js";

const path = "settings/model";

export function modelSettingsView() {
  return `<section class="settings-section model-settings" aria-labelledby="model-settings-title">
    <header class="settings-section-heading">
      <span class="settings-section-icon">${icon("sparkles")}</span>
      <h2 id="model-settings-title">AI 接口配置</h2>
      <button id="model-add" class="outline" type="button" disabled>新增接口</button>
    </header>
    <form id="model-settings-form">
      <div class="model-connections" role="radiogroup" aria-label="当前使用的 AI 接口"></div>
      <fieldset aria-label="模型连接" hidden disabled>
        <legend></legend>
        <label class="model-settings-wide"><span>连接名称（可选）</span><input name="name" maxlength="80" placeholder="默认使用模型 ID"></label>
        <label class="model-settings-wide">
          <span>Base URL</span>
          <input name="baseUrl" type="url" required maxlength="500" placeholder="https://api.example.com/v1" autocomplete="off">
        </label>
        <label>
          <span>模型 ID</span>
          <input name="modelId" required maxlength="200" autocomplete="off">
        </label>
        <label>
          <span>接口协议</span>
          <select name="protocol">
            <option value="chat_completions">OpenAI Chat Completions</option>
            <option value="responses">OpenAI Responses</option>
          </select>
        </label>
        <label>
          <span>API Key（可选）</span>
          <input name="apiKey" type="password" maxlength="4096" autocomplete="new-password" aria-describedby="model-settings-key-help">
          <small id="model-settings-key-help"></small>
        </label>
        <label>
          <span>单次输出上限（token）</span>
          <input name="maxOutputTokens" type="number" min="1" max="1000000" step="1" placeholder="使用服务商默认值">
          <small>低消耗提问仍会应用自身上限。</small>
        </label>
        <label class="model-settings-clear model-settings-wide" hidden>
          <input name="clearApiKey" type="checkbox">移除已保存的 API Key
        </label>
      </fieldset>
      <div class="model-settings-footer">
        <span role="status" aria-live="polite">正在读取接口配置…</span>
        <button class="outline" type="button" id="model-reload" hidden>重新加载配置</button>
        <button class="outline" type="button" id="model-cancel" hidden>取消</button>
        <button class="primary" type="submit" hidden disabled>保存 AI 配置</button>
      </div>
    </form>
  </section>`;
}

export function bindModelSettings(form) {
  const fieldset = form.querySelector("fieldset");
  const status = form.querySelector('[role="status"]');
  const add = form.closest("section").querySelector("#model-add");
  const list = form.querySelector(".model-connections");
  const reload = form.querySelector("#model-reload");
  const cancel = form.querySelector("#model-cancel");
  const submit = form.querySelector('[type="submit"]');
  const keyHelp = form.querySelector("#model-settings-key-help");
  const fields = form.elements;
  let catalog;
  let editing;

  function renderList() {
    list.innerHTML =
      catalog.connections
        .map((item) => {
          const current = catalog.activeId === item.id;
          return `<div class="model-connection-row">
        <label><input type="radio" name="activeConnection" value="${esc(item.id)}" ${current ? "checked" : ""}>
          <span><strong>${esc(item.name)}</strong><small>${esc(item.modelId)} · ${item.protocol === "responses" ? "Responses" : "Chat Completions"}</small>
          <small>${esc(item.baseUrl)}</small></span></label>
        <button type="button" class="outline" data-edit="${esc(item.id)}" aria-label="编辑 ${esc(item.name)}">编辑</button></div>`;
        })
        .join("") || "<p>还没有 AI 接口，添加后即可使用。</p>";
  }

  function openEditor(config) {
    editing = config;
    fieldset.hidden = cancel.hidden = submit.hidden = false;
    fieldset.querySelector("legend").textContent = config.id
      ? "编辑接口"
      : "新增接口";
    for (const name of [
      "name",
      "baseUrl",
      "modelId",
      "protocol",
      "maxOutputTokens",
    ]) {
      fields[name].value = config[name] ?? "";
    }
    fields.apiKey.value = "";
    fields.clearApiKey.checked = false;
    fields.clearApiKey.closest("label").hidden = !config.hasApiKey;
    status.textContent = "";
    updateKeyField();
    busy(false);
    fields.namedItem("name").focus();
  }

  function closeEditor() {
    editing = undefined;
    fields.apiKey.value = "";
    fieldset.hidden = cancel.hidden = submit.hidden = true;
  }

  function updateKeyField() {
    fields.apiKey.disabled = fields.clearApiKey.checked;
    keyHelp.textContent = !editing.hasApiKey
      ? "密钥仅保存在知识云后端。"
      : fields.baseUrl.value.trim().replace(/\/+$/, "") !== editing.baseUrl
        ? "更换接口地址时，请填写该服务的密钥。"
        : "已配置密钥，留空可沿用。";
  }

  function busy(pending) {
    fieldset.disabled = submit.disabled = pending || !editing;
    reload.disabled = cancel.disabled = pending;
    add.disabled = pending || !catalog || Boolean(editing);
    for (const control of list.querySelectorAll("button, input"))
      control.disabled = add.disabled;
  }

  async function save(payload, message) {
    busy(true);
    try {
      catalog = await api(
        path,
        { ...payload, expectedVersion: catalog.version },
        "PUT",
      );
      closeEditor();
      reload.hidden = true;
      status.textContent = message;
    } catch (error) {
      status.textContent = error.message;
      reload.hidden = error.status !== 409;
    } finally {
      renderList();
      busy(false);
    }
  }

  async function loadConfig() {
    busy(true);
    reload.hidden = true;
    try {
      catalog = await api(path);
      closeEditor();
      renderList();
      status.textContent = "";
    } catch (error) {
      status.textContent = error.message;
      reload.hidden = false;
    } finally {
      busy(false);
    }
  }

  add.onclick = () => openEditor({ protocol: "chat_completions" });
  list.onclick = (event) => {
    const id = event.target.closest("[data-edit]")?.dataset.edit;
    if (id) openEditor(catalog.connections.find((item) => item.id === id));
  };
  list.onchange = (event) =>
    void save({ action: "select", id: event.target.value }, "已切换当前接口");
  cancel.onclick = () => {
    closeEditor();
    status.textContent = "";
    busy(false);
  };
  form.oninput = () => {
    if (!editing) return;
    updateKeyField();
    status.textContent = "有未保存的更改";
  };
  reload.onclick = () => void loadConfig();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (fieldset.disabled) return;
    const data = new FormData(form);
    const input = Object.fromEntries(data);
    const payload = {
      baseUrl: input.baseUrl.trim(),
      modelId: input.modelId.trim(),
      protocol: input.protocol,
      maxOutputTokens: input.maxOutputTokens
        ? Number(input.maxOutputTokens)
        : null,
      name: input.name.trim() || input.modelId.trim(),
      action: editing.id ? "edit" : "add",
      id: editing.id,
    };
    if (input.clearApiKey) payload.apiKey = null;
    else if (input.apiKey?.trim()) payload.apiKey = input.apiKey.trim();
    await save(payload, "AI 配置已保存");
  };
  void loadConfig();
}
