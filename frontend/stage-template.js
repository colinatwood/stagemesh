(function () {
  "use strict";
  const q = (selector) => document.querySelector(selector);
  const canvas = q("#templateCanvas");
  if (!canvas) return;
  const gridToggle = q("#templateGridToggle");
  gridToggle.addEventListener("click", () => {
    const hidden = canvas.classList.toggle("gridHidden");
    gridToggle.setAttribute("aria-pressed", String(!hidden));
  });

  const storageKey = "stagemesh.stage-template.v1";
  let objects = [];
  let selectedId = null;
  let drag = null;
  let placement = null;
  let serverTemplateId = null;
  let serverRevision = null;
  let serverDirty = false;
  const presets = {
    club: {name: "Small club", description: "Compact vocal, guitar, drum, and monitor layout", objects: [
      ["performer", "Lead vocal", 50, 42], ["microphone", "Vocal mic", 50, 53], ["monitor", "Wedge L", 35, 62], ["monitor", "Wedge R", 65, 62], ["speaker", "Main L", 16, 30], ["speaker", "Main R", 84, 30]
    ]},
    rehearsal: {name: "Duo rehearsal", description: "Two players with a vocal mic for a compact rehearsal", objects: [
      ["performer", "Player 1", 35, 40], ["performer", "Player 2", 65, 40], ["microphone", "Vocal mic", 50, 64]
    ]},
    arena: {name: "Arena stage", description: "Frontline, backline, PA, and side-fill starter layout", objects: [
      ["performer", "Lead vocal", 50, 40], ["performer", "Drums", 50, 25], ["performer", "Bass", 32, 42], ["performer", "Keys", 68, 42], ["microphone", "Vocal mic", 50, 52], ["monitor", "Side-fill L", 18, 50], ["monitor", "Side-fill R", 82, 50], ["speaker", "PA L", 9, 26], ["speaker", "PA R", 91, 26], ["light", "Front wash", 50, 10]
    ]},
    festival: {name: "Festival stage", description: "Large-stage systems, FOH, power, and calibration markers", objects: [
      ["performer", "Lead vocal", 50, 45], ["performer", "Drums", 50, 28], ["performer", "Guitar L", 30, 45], ["performer", "Guitar R", 70, 45], ["microphone", "Calibration mic", 50, 72], ["monitor", "Monitor L", 27, 63], ["monitor", "Monitor R", 73, 63], ["speaker", "Array L", 8, 25], ["speaker", "Array R", 92, 25], ["light", "Truss wash L", 25, 12], ["light", "Truss wash R", 75, 12], ["marker", "FOH", 50, 88]
    ]}
  };
  const stageGlyphs = new Set(["performer", "microphone", "monitor", "speaker", "light", "marker"]);
  const esc = (value) => String(value).replace(/[&<>\"]/g, (char) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[char]));
  const validateTemplateDocument = (parsed, {allowObjectDefaults = false, fallbackName = ""} = {}) => {
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.version !== 1) throw new Error("supported template version 1 required");
    if (!Array.isArray(parsed.objects) || parsed.objects.length > 5000) throw new Error("objects must be an array of at most 5000 entries");
    if (parsed.name !== undefined && (typeof parsed.name !== "string" || !parsed.name.trim() || parsed.name.length > 128)) throw new Error("template name must contain 1–128 characters");
    const ids = new Set();
    const normalized = parsed.objects.map((item, index) => {
      const fail = (message) => { throw new Error(`Object ${index + 1}: ${message}`); };
      if (!item || typeof item !== "object" || Array.isArray(item)) fail("object record required");
      if (typeof item.label !== "string" || !item.label.trim() || item.label.length > 128) fail("label must contain 1–128 characters");
      const id = item.id === undefined && allowObjectDefaults ? `import-${Date.now()}-${index}` : item.id;
      if (typeof id !== "string" || !id || ids.has(id)) fail("nonempty unique ID required");
      ids.add(id);
      const type = item.type === undefined && allowObjectDefaults ? "marker" : item.type;
      if (typeof type !== "string" || !type || type.length > 32) fail("type must contain 1–32 characters");
      const x = item.x === undefined && allowObjectDefaults ? 50 : item.x;
      const y = item.y === undefined && allowObjectDefaults ? 50 : item.y;
      if (![x, y].every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100)) fail("coordinates must be finite numbers between 0 and 100");
      if (item.rotation !== undefined && (typeof item.rotation !== "number" || !Number.isFinite(item.rotation) || item.rotation < 0 || item.rotation >= 360)) fail("orientation must be a finite number from 0 up to 360 degrees");
      return {...item, id, type, x, y};
    });
    const result = {version: 1, name: parsed.name === undefined ? fallbackName : parsed.name, objects: normalized};
    const {dimensions} = parsed;
    if (dimensions !== undefined) {
      if (!dimensions || typeof dimensions !== "object" || Array.isArray(dimensions)
          || !Number.isFinite(dimensions.width) || dimensions.width < 2 || dimensions.width > 120
          || !Number.isFinite(dimensions.depth) || dimensions.depth < 2 || dimensions.depth > 80) {
        throw new Error("stage width must be 2–120 m and depth must be 2–80 m");
      }
      result.dimensions = {width: dimensions.width, depth: dimensions.depth};
    }
    return result;
  };
  let dimensions;
  let persistedName = q("#templateName").value;
  let pendingAction = null;
  const assertEditorAvailable = (action) => {
    if (drag) throw new Error(`finish or cancel the active object move before ${action}`);
    if (placement?.isEditing()) throw new Error(`save or cancel the active placement before ${action}`);
    if (pendingAction) throw new Error(`wait for ${pendingAction.action} to finish before ${action}`);
  };
  const beginAsyncAction = (action) => {
    assertEditorAvailable(action);
    const operation = {action};
    pendingAction = operation;
    return operation;
  };
  const endAsyncAction = (operation) => {
    if (pendingAction === operation) pendingAction = null;
  };
  const writeDraft = (nextObjects = objects, nextName = q("#templateName").value, nextDimensions = dimensions) => {
    if (typeof nextName !== "string" || !nextName.trim() || nextName.length > 128) throw new Error("template name must contain 1–128 characters");
    localStorage.setItem(storageKey, JSON.stringify({version: 1, name: nextName, objects: nextObjects, dimensions: nextDimensions ?? undefined}));
    persistedName = nextName;
    dimensions = nextDimensions ?? undefined;
  };
  const save = () => {
    writeDraft();
    if (serverTemplateId) serverDirty = true;
  };
  const replaceLocalDraft = (nextObjects, nextSelectedId, nextName = q("#templateName").value) => {
    writeDraft(nextObjects, nextName);
    objects = nextObjects; selectedId = nextSelectedId; q("#templateName").value = nextName;
    if (serverTemplateId) serverDirty = true;
  };
  const load = () => {
    try {
      const serialized = localStorage.getItem(storageKey);
      if (serialized === null) return;
      const parsed = validateTemplateDocument(JSON.parse(serialized), {fallbackName: q("#templateName").value});
      objects = parsed.objects;
      dimensions = parsed.dimensions;
      q("#templateName").value = parsed.name;
      persistedName = parsed.name;
    } catch (error) {
      objects = [];
      q("#templateHint").textContent = `Local draft rejected: ${error.message}. Stored data was preserved for recovery.`;
    }
  };
  const selected = () => (placement?.view() || objects).find((item) => item.id === selectedId);
  const renderSelection = () => {
    const item = selected();
    const label = q("#templateSelectionLabel");
    const meta = q("#templateSelectionMeta");
    const x = q("#templateSelectionX");
    const y = q("#templateSelectionY");
    if (label) label.value = item?.label || "No selection";
    if (meta) meta.textContent = item ? `${item.type} object · local draft` : "Choose an object on the canvas";
    if (x) x.value = item ? `${Math.round(item.x)}%` : "—";
    if (y) y.value = item ? `${Math.round(item.y)}%` : "—";
  };
  globalThis.StageMeshTemplateRenderSelection = renderSelection;
  const api = async (method, path, body) => {
    const response = await fetch(path, {
      method: method, headers: body ? {"Content-Type": "application/json"} : {},
      body: body ? JSON.stringify(body) : undefined
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Request failed (" + response.status + ")");
    return result;
  };
  const refreshSaved = async (selectId) => {
    const select = q("#templateSaved");
    const data = await api("GET", "/api/v1/templates");
    select.replaceChildren(new Option("Select a saved project", ""));
    (data.templates || []).forEach((item) => {
      select.add(new Option(item.name + " · r" + item.revision + " · " + item.state, item.templateId));
    });
    if (selectId && Array.from(select.options).some((option) => option.value === selectId)) select.value = selectId;
    q("#templateLoadSaved").disabled = !select.value;
    return data.templates || [];
  };
  const loadSaved = async (templateId) => {
    const action = "server load";
    const operation = beginAsyncAction(action);
    try {
      const item = await api("GET", "/api/v1/templates/" + encodeURIComponent(templateId));
      if (!item || typeof item !== "object" || Array.isArray(item)
          || typeof item.templateId !== "string" || item.templateId !== templateId
          || !Number.isInteger(item.revision) || item.revision < 1) {
        throw new Error("server template identity or revision is invalid");
      }
      const document = validateTemplateDocument(item);
      writeDraft(document.objects, document.name, document.dimensions ?? null);
      serverTemplateId = item.templateId; serverRevision = item.revision; serverDirty = false;
      objects = document.objects; selectedId = null; q("#templateName").value = document.name;
      renderDimensions(); render();
      q("#templateDeleteServer").disabled = false;
      q("#templateHint").textContent = "Loaded server revision " + serverRevision + ". Local edits must be saved as a new revision.";
    } finally { endAsyncAction(operation); }
  };
  const saveServer = async () => {
    const action = "server save";
    const operation = beginAsyncAction(action);
    try {
      const nameInput = q("#templateName");
      const document = {name: nameInput.value.trim() || "Untitled stage template", objects, dimensions};
      try { replaceLocalDraft(objects, selectedId, document.name); }
      catch (error) { nameInput.value = persistedName; throw error; }
      const item = serverTemplateId
        ? await api("PATCH", "/api/v1/templates/" + encodeURIComponent(serverTemplateId), {expectedRevision: serverRevision, document: document})
        : await api("POST", "/api/v1/templates", document);
      serverTemplateId = item.templateId; serverRevision = item.revision; serverDirty = false;
      let refreshError = null;
      try { await refreshSaved(serverTemplateId); }
      catch (error) { refreshError = error; }
      render();
      q("#templateHint").textContent = "Saved revision " + serverRevision + " to the StageMesh server. Physical outputs remain disarmed."
        + (refreshError ? " Saved-template list refresh failed: " + refreshError.message + "." : "");
    } finally { endAsyncAction(operation); }
  };
  const deleteServer = async () => {
    if (!serverTemplateId) return;
    const action = "server delete";
    const operation = beginAsyncAction(action);
    try {
      await api("DELETE", "/api/v1/templates/" + encodeURIComponent(serverTemplateId), {expectedRevision: serverRevision});
      serverTemplateId = null; serverRevision = null; serverDirty = false;
      q("#templateSaved").value = "";
      let refreshError = null;
      try { await refreshSaved(""); }
      catch (error) { refreshError = error; }
      render();
      q("#templateHint").textContent = "Saved template deleted. The local draft remains available."
        + (refreshError ? " Saved-template list refresh failed: " + refreshError.message + "." : "");
    } finally { endAsyncAction(operation); }
  };
  const renderStatus = () => {
    const stateLabel = serverTemplateId ? "SERVER r" + serverRevision + (serverDirty ? " · UNSAVED" : "") : "LOCAL DRAFT";
    q("#templateStatus").textContent = objects.length + " OBJECT" + (objects.length === 1 ? "" : "S") + " · " + stateLabel
      + (placement?.isEditing() ? " · EDITING PLACEMENT" : "");
  };
  const defaultDimensions = {width: 12, depth: 8};
  const venueSizes = {
    pub: {width: 4, depth: 3},
    club: {width: 8, depth: 5},
    concert: defaultDimensions,
    festival: {width: 26, depth: 16}
  };
  const venueForm = q("#stageSizeForm");
  const venueSize = q("#stageSizePreset");
  const stageWidth = q("#stageWidth");
  const stageDepth = q("#stageDepth");
  const formatDistance = new Intl.NumberFormat(undefined, {maximumFractionDigits: 2});
  const renderDimensions = () => {
    const {width, depth} = dimensions ?? defaultDimensions;
    stageWidth.value = width;
    stageDepth.value = depth;
    venueSize.value = Object.keys(venueSizes).find(key =>
      venueSizes[key].width === width && venueSizes[key].depth === depth) ?? "custom";
    q("#stageDimensions").textContent = `${formatDistance.format(width)} × ${formatDistance.format(depth)} m`;
    q("#stagePlan").style.setProperty("--stage-ratio", Math.max(.6, Math.min(3, width / depth)));
  };
  venueSize.addEventListener("change", () => {
    const size = venueSizes[venueSize.value];
    if (!size) { stageWidth.focus(); return; }
    stageWidth.value = size.width;
    stageDepth.value = size.depth;
  });
  for (const field of [stageWidth, stageDepth]) {
    field.addEventListener("input", () => { venueSize.value = "custom"; });
  }
  venueForm.addEventListener("submit", event => {
    event.preventDefault();
    try {
      assertEditorAvailable("resizing the stage");
      const width = stageWidth.valueAsNumber, depth = stageDepth.valueAsNumber;
      if (!venueForm.reportValidity()) return;
      writeDraft(objects, persistedName, {width, depth});
      if (serverTemplateId) serverDirty = true;
      renderDimensions(); render();
      q("#templateHint").textContent = "Stage size applied. Objects kept their relative positions.";
    } catch (error) {
      q("#templateHint").textContent = `Stage size not changed: ${error.message}.`;
    }
  });

  q("#stageProjectNew").addEventListener("click", () => {
    const nameInput = q("#templateName");
    const newName = nameInput.defaultValue;
    try {
      assertEditorAvailable("starting a new project");
      const hasDraft = objects.length || dimensions || serverTemplateId || persistedName !== newName;
      if (hasDraft && !window.confirm("Start a new project and replace this local draft? Saved templates are kept.")) return;
      writeDraft([], newName, null);
      objects = []; selectedId = null;
      serverTemplateId = null; serverRevision = null; serverDirty = false;
      q("#templateSaved").value = "";
      nameInput.value = newName;
      renderDimensions(); render();
      q("#templateHint").textContent = "New project started.";
      nameInput.focus();
    } catch (error) {
      q("#templateHint").textContent = `New project not created: ${error.message}. Previous draft preserved.`;
    }
  });

  const preview = globalThis.StageMeshStagePreview?.create({
    objects: () => objects,
    dimensions: () => dimensions ?? defaultDimensions,
    canOpen: () => !placement?.isEditing() && !drag,
    report: (message) => { q("#templateHint").textContent = message; }
  });

  const positionStageObject = (node, item) => {
    node.style.left = `${item.x}%`;
    node.style.top = `${item.y}%`;
    const edges = [];
    if (item.x < 20) edges.push("left");
    if (item.x > 80) edges.push("right");
    if (item.y > 88) edges.push("bottom");
    node.dataset.stageEdge = edges.join(" ");
  };
  const render = () => {
    canvas.querySelectorAll(".templateObject").forEach((node) => node.remove());
    q("#templateDelete").disabled = !selected();
    q("#templateLoadSaved").disabled = !q("#templateSaved").value;
    q("#templateDeleteServer").disabled = !serverTemplateId || q("#templateSaved").value !== serverTemplateId;
    renderStatus();
    globalThis.StageMeshTemplateRenderSelection?.();
    const empty = q(".templateEmpty");
    const visibleObjects = placement?.view() || objects;
    if (empty) empty.hidden = visibleObjects.length > 0;
    preview?.refresh();
    visibleObjects.forEach((item) => {
      const node = document.createElement("button");
      const glyph = stageGlyphs.has(item.type) ? item.type : "marker";
      node.type = "button"; node.className = `templateObject template-${glyph}${item.id === selectedId ? " selected" : ""}`;
      node.dataset.id = item.id;
      positionStageObject(node, item);
      node.style.setProperty("--stage-heading", `${item.rotation || 0}deg`);
      node.setAttribute("aria-label", `${item.label}, ${item.type}. ${placement ? "Click to edit position and orientation; click the stage to save; Escape cancels." : "Use arrow keys to move; Shift moves ten percent."}`);
      node.setAttribute("aria-pressed", String(item.id === selectedId));
      const selectObject = () => {
        selectedId = item.id;
        canvas.querySelectorAll(".templateObject").forEach((button) => {
          const active = button.dataset.id === selectedId;
          button.classList.toggle("selected", active); button.setAttribute("aria-pressed", String(active));
        });
        q("#templateDelete").disabled = false;
        globalThis.StageMeshTemplateRenderSelection?.();
      };
      node.addEventListener("click", () => { selectObject(); placement?.editObject(item.id, node); });
      placement?.contextOptions(node, () => placement.editObject(item.id, node));
      node.addEventListener("keydown", (event) => {
        const direction = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[event.key];
        if (!direction || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
        event.preventDefault();
        if (drag || pendingAction) return;
        if (placement?.isEditing()) { placement.moveKey(event); return; }
        selectObject();
        const step = event.shiftKey ? 10 : 1;
        const previous = {x: item.x, y: item.y};
        item.x = Math.max(0, Math.min(100, item.x + direction[0] * step));
        item.y = Math.max(0, Math.min(100, item.y + direction[1] * step));
        positionStageObject(node, item);
        try {
          save();
          q("#templateHint").textContent = `${item.label}: ${item.x}%, ${item.y}%. Position saved to this local draft.`;
        } catch (error) {
          item.x = previous.x; item.y = previous.y;
          positionStageObject(node, item);
          q("#templateHint").textContent = `Move not saved: ${error.message}. Previous position restored.`;
        }
        globalThis.StageMeshTemplateRenderSelection?.();
      });
      node.innerHTML = `<span class="stageObjectBadge" aria-hidden="true"><i class="stageGlyph stageGlyph-${glyph}"></i><i class="stageHeading"></i></span><strong>${esc(item.label)}</strong>`;
      node.title = `${item.label} · ${item.type}`;
      node.addEventListener("pointerdown", (event) => {
        if (placement) return;
        if (drag || pendingAction || (event.button !== undefined && event.button !== 0)) {
          if (pendingAction) q("#templateHint").textContent = `Move not started: wait for ${pendingAction.action} to finish.`;
          return;
        }
        event.preventDefault();
        try { node.setPointerCapture(event.pointerId); }
        catch { q("#templateHint").textContent = "Move could not start. Previous position preserved."; return; }
        selectObject(); node.focus();
        drag = {id: item.id, pointerId: event.pointerId, x: item.x, y: item.y};
      });
      node.addEventListener("pointermove", (event) => {
        if (!drag || drag.id !== item.id || drag.pointerId !== event.pointerId) return;
        const rect = canvas.getBoundingClientRect();
        item.x = Math.max(4, Math.min(96, ((event.clientX - rect.left) / rect.width) * 100));
        item.y = Math.max(7, Math.min(93, ((event.clientY - rect.top) / rect.height) * 100));
        positionStageObject(node, item);
        globalThis.StageMeshTemplateRenderSelection?.();
      });
      node.addEventListener("pointerup", (event) => {
        if (drag?.id !== item.id || drag.pointerId !== event.pointerId) return;
        const previous = drag;
        drag = null;
        try {
          save();
          q("#templateHint").textContent = "Position saved to this local draft.";
        } catch (error) {
          item.x = previous.x; item.y = previous.y;
          positionStageObject(node, item);
          q("#templateHint").textContent = `Move not saved: ${error.message}. Previous position restored.`;
        }
        globalThis.StageMeshTemplateRenderSelection?.();
      });
      const cancelMove = (event) => {
        if (drag?.id !== item.id || drag.pointerId !== event.pointerId) return;
        item.x = drag.x; item.y = drag.y; drag = null;
        positionStageObject(node, item);
        q("#templateHint").textContent = "Move cancelled. Previous position preserved.";
        globalThis.StageMeshTemplateRenderSelection?.();
      };
      node.addEventListener("pointercancel", cancelMove);
      node.addEventListener("lostpointercapture", cancelMove);
      canvas.appendChild(node);
    });
  };
  const makeObjects = (preset) => preset.objects.map(([type, label, x, y], index) => ({id: `${type}-${Date.now()}-${index}-${Math.random().toString(16).slice(2)}`, type, label, x, y}));
  const applyPreset = (key) => {
    const preset = presets[key]; if (!preset) return;
    try {
      assertEditorAvailable("applying a preset");
      replaceLocalDraft(makeObjects(preset), null); render();
      q("#templateHint").textContent = `${preset.name} loaded into the local draft. Customize before export.`;
    } catch (error) { q("#templateHint").textContent = `Preset not applied: ${error.message}. Previous draft preserved.`; }
  };
  const renderPresets = () => {
    const host = q("#templatePresets");
    Object.entries(presets).forEach(([key, preset]) => {
      const card = document.createElement("article"); card.className = "templatePreset"; card.draggable = true;
      const dots = preset.objects.map(([type, , x, y]) =>
        `<i class="template-${type}" style="left:${x}%;top:${y}%"></i>`).join("");
      card.innerHTML = `<div class="stageThumbnail" aria-hidden="true">${dots}</div><div><strong>${esc(preset.name)}</strong><span>${esc(preset.description)}</span><small>${preset.objects.length} starter objects</small></div><button type="button">Apply</button>`;
      card.querySelector("button").addEventListener("click", () => applyPreset(key));
      placement?.contextOptions(card, () => placement.begin(makeObjects(preset), card, {replace: true, title: `${preset.name} options`}));
      card.addEventListener("dragstart", (event) => { event.dataTransfer.setData("application/x-stagemesh-template", key); event.dataTransfer.effectAllowed = "copy"; });
      host.appendChild(card);
    });
  };
  placement = globalThis.StageMeshPlacement?.create({
    canvas, getObjects: () => objects, getSelection: () => selectedId,
    select: id => { selectedId = id; }, assertAvailable: assertEditorAvailable,
    render, commit: (items, id) => {
      const document = validateTemplateDocument({version: 1, name: q("#templateName").value, objects: items});
      replaceLocalDraft(document.objects, id);
    }, hint: message => { q("#templateHint").textContent = message; }
  });
  q("#templateName").addEventListener("change", () => {
    if (drag || placement?.isEditing()) {
      q("#templateName").value = persistedName;
      q("#templateHint").textContent = "Name not saved while an object is moving. Finish or cancel the move, then rename.";
      return;
    }
    if (pendingAction) {
      q("#templateName").value = persistedName;
      q("#templateHint").textContent = `Name not saved: wait for ${pendingAction.action} to finish. Previous name restored.`;
      return;
    }
    try {
      save(); renderStatus();
      q("#templateHint").textContent = "Template name saved to this local draft. Save to the server to create a new revision.";
    } catch (error) {
      q("#templateName").value = persistedName;
      q("#templateHint").textContent = `Name not saved: ${error.message}. Previous name restored.`;
    }
  });
  q("#templateSaved").addEventListener("change", () => {
    q("#templateLoadSaved").disabled = !q("#templateSaved").value;
    q("#templateDeleteServer").disabled = !serverTemplateId || q("#templateSaved").value !== serverTemplateId;
  });
  q("#templateLoadSaved").addEventListener("click", async () => {
    try { await loadSaved(q("#templateSaved").value); }
    catch (error) { q("#templateHint").textContent = "Load failed: " + error.message + ". Previous local draft preserved."; }
  });
  q("#templateSaveServer").addEventListener("click", async () => {
    try { await saveServer(); }
    catch (error) { q("#templateHint").textContent = "Save failed: " + error.message + ". Reload before overwriting if another editor changed the template."; }
  });
  q("#templateDeleteServer").addEventListener("click", async () => {
    try { await deleteServer(); }
    catch (error) { q("#templateHint").textContent = "Delete failed: " + error.message; }
  });
  q("#templateAdd").addEventListener("click", () => {
    const type = q("#templateObjectType").value;
    const label = q("#templateObjectLabel").value.trim() || "New object";
    const item = {id: `${type}-${Date.now()}-${Math.random().toString(16).slice(2)}`, type, label, x: 50, y: 50};
    if (placement) { placement.begin([item], q("#templateAdd")); return; }
    try {
      assertEditorAvailable("adding an object");
      replaceLocalDraft([...objects, item], item.id); render();
      q("#templateHint").textContent = `${label} added. Drag it to position it.`;
    } catch (error) { q("#templateHint").textContent = `Object not added: ${error.message}. Previous draft preserved.`; }
  });
  globalThis.document?.querySelectorAll("[data-template-kind]").forEach((button) => {
    placement?.contextOptions(button, () => placement.begin([{
      id: `${button.dataset.templateKind}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      type: button.dataset.templateKind, label: button.querySelector("strong")?.textContent || "New object", x: 50, y: 50
    }], button));
    button.addEventListener("click", () => {
      const type = button.dataset.templateKind;
      q("#templateObjectType").value = type;
      q("#templateObjectLabel").value = button.querySelector("strong")?.textContent || "New object";
      globalThis.document.querySelectorAll("[data-template-kind]").forEach((item) => {
        const active = item === button;
        item.classList.toggle("active", active);
        item.setAttribute("aria-pressed", String(active));
      });
      q("#templateObjectLabel").focus();
    });
  });
  q("#templateObjectSearch")?.addEventListener("input", (event) => {
    const query = event.target.value.trim().toLowerCase();
    const choices = Array.from(globalThis.document.querySelectorAll("[data-template-kind]"));
    let visible = 0;
    choices.forEach((button) => {
      button.hidden = Boolean(query) && !button.textContent.toLowerCase().includes(query);
      if (!button.hidden) visible += 1;
    });
    const status = q("#templateObjectSearchStatus");
    if (status) status.textContent = query
      ? `${visible} matching object type${visible === 1 ? "" : "s"}.`
      : `${choices.length} object types available.`;
  });
  q("#templateDelete").addEventListener("click", () => {
    if (!selected()) return;
    try { assertEditorAvailable("deleting an object"); replaceLocalDraft(objects.filter((item) => item.id !== selectedId), null); render(); }
    catch (error) { q("#templateHint").textContent = `Object not deleted: ${error.message}. Previous draft preserved.`; }
  });
  q("#templateReset").addEventListener("click", () => {
    try {
      assertEditorAvailable("resetting the draft");
      replaceLocalDraft([], null); render();
      q("#templateHint").textContent = "Draft reset. No backend or hardware state was changed.";
    } catch (error) { q("#templateHint").textContent = `Draft not reset: ${error.message}. Previous draft preserved.`; }
  });
  q("#templateExport").addEventListener("click", () => {
    const nameInput = q("#templateName");
    let exported;
    try {
      assertEditorAvailable("exporting the draft");
      exported = validateTemplateDocument({version: 1, name: nameInput.value, objects, dimensions});
    } catch (error) {
      q("#templateHint").textContent = `Export not created: ${error.message}. Local draft preserved.`;
      return;
    }
    let href = null;
    try {
      const blob = new Blob([JSON.stringify(exported, null, 2)], {type: "application/json"});
      const link = document.createElement("a");
      href = URL.createObjectURL(blob); link.href = href; link.download = "stagemesh-stage-template.json"; link.click();
      q("#templateHint").textContent = "Template export download requested.";
    } catch (error) {
      q("#templateHint").textContent = `Export could not start: ${error.message}. Local draft preserved.`;
    } finally { if (href) URL.revokeObjectURL(href); }
  });
  q("#templateImportButton").addEventListener("click", () => q("#templateImport").click());
  q("#templateImport").addEventListener("change", async (event) => {
    const file = event.target.files?.[0]; if (!file) return;
    const action = "template import";
    let operation = null;
    try {
      operation = beginAsyncAction(action);
      const imported = validateTemplateDocument(JSON.parse(await file.text()), {allowObjectDefaults: true, fallbackName: q("#templateName").value});
      // Persist the complete validated replacement before changing the visible draft.
      writeDraft(imported.objects, imported.name, imported.dimensions ?? null);
      objects = imported.objects; selectedId = null; q("#templateName").value = imported.name;
      if (serverTemplateId) serverDirty = true;
      renderDimensions(); render(); q("#templateHint").textContent = "Template imported into the local draft.";
    } catch (error) { q("#templateHint").textContent = `Import rejected: ${error.message}`; }
    finally { endAsyncAction(operation); event.target.value = ""; }
  });
  canvas.addEventListener("dragover", (event) => { if (event.dataTransfer.types.includes("application/x-stagemesh-template")) { event.preventDefault(); canvas.classList.add("dropTarget"); } });
  canvas.addEventListener("dragleave", () => canvas.classList.remove("dropTarget"));
  canvas.addEventListener("drop", (event) => { const key = event.dataTransfer.getData("application/x-stagemesh-template"); if (!key) return; event.preventDefault(); canvas.classList.remove("dropTarget"); applyPreset(key); });
  document.addEventListener("stagemesh:before-workspace-change", event => {
    if (placement?.isEditing() || drag || pendingAction) {
      event.preventDefault();
      q("#templateHint").textContent = "Save or cancel the current edit before changing workspaces.";
    }
  });
  load(); renderDimensions(); render();
  renderPresets();
  refreshSaved("").catch((error) => {
    q("#templateHint").textContent = "Server template library unavailable: " + error.message + ". Local editing remains available.";
  });
}());
