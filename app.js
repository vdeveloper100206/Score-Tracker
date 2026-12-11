(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const uid = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  })[char]);

  const state = {
    collections: [],
    files: [],
    records: [],
    configs: {},
    currentCollectionId: null,
    editingRowId: null,
    editingFileId: null,
    editingFileSnapshot: null,
    pendingRows: new Set(),
    backendOutOfSync: false
  };

  const colors = ["#ffd84d", "#a8d8ea", "#ffaaa5", "#b8e986", "#c4b5fd", "#ffc857", "#98d8c8"];
  const icons = ["M4 7h16v11H4zM4 7l2-3h5l2 3", "M5 4h14v16H5zM8 8h8M8 12h8M8 16h5", "M12 3l9 5v8l-9 5-9-5V8z"];
  let confirmCallback = null;
  const loadingRequests = { keys: new Set(), active: new Map() };
  let loadingRequestId = 0;

  const api = {
    async request(action, payload = {}) {
      const baseUrl = window.APP_CONFIG?.API_URL?.trim();
      if (!baseUrl) return null;
      const response = await fetch(`${baseUrl}?action=${encodeURIComponent(action)}&v=${Date.now()}`, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action, payload })
      });
      if (!response.ok) throw new Error(`Request failed (${response.status})`);
      const result = await response.json();
      if (!result.success) throw new Error(result.error || "Operation failed");
      return result.data;
    },
    async readAll() {
      const data = await this.request("readAll");
      if (data) {
        state.collections = data.collections || [];
        state.files = data.files || [];
        state.records = data.records || [];
        state.configs = data.configs || {};
        state.files.forEach((file) => {
          state.records.filter((record) => record.fileId === file.id)
            .forEach((record) => recalculateRecord(file, record));
        });
      }
      return true;
    }
  };

  const modals = {};

  function initializeModals() {
    modals.collection = new bootstrap.Modal($("#collectionModal"));
    modals.file = new bootstrap.Modal($("#fileModal"));
    modals.editFile = new bootstrap.Modal($("#editFileModal"));
    modals.formula = new bootstrap.Modal($("#formulaModal"));
    modals.download = new bootstrap.Modal($("#downloadModal"));
    modals.confirm = new bootstrap.Modal($("#confirmModal"));
  }

  function toast(message, type = "success") {
    const element = document.createElement("div");
    element.className = `toast app-toast show ${type === "error" ? "text-bg-danger" : "text-bg-success"}`;
    element.innerHTML = `<div class="d-flex"><div class="toast-body">${escapeHtml(message)}</div><button type="button" class="btn-close btn-close-white me-2 m-auto" aria-label="Close"></button></div>`;
    $("#toastContainer").appendChild(element);
    $(".btn-close", element).addEventListener("click", () => element.remove());
    setTimeout(() => element.remove(), 3200);
  }

  function renderLoadingIndicator() {
    const indicator = $("#loadingIndicator");
    const activeMessages = Array.from(loadingRequests.active.values());
    if (!activeMessages.length) {
      indicator.hidden = true;
      return;
    }
    $("#loadingMessage").textContent = activeMessages[activeMessages.length - 1];
    indicator.hidden = false;
  }

  async function withLoading(button, message, lockKey, operation) {
    if ((button && button.disabled) || loadingRequests.keys.has(lockKey)) return false;
    if (button) {
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
    }
    loadingRequests.keys.add(lockKey);
    const requestId = ++loadingRequestId;
    loadingRequests.active.set(requestId, message);
    try {
      renderLoadingIndicator();
      return await operation();
    } catch (error) {
      toast(error && error.message || "The request failed", "error");
      return false;
    } finally {
      loadingRequests.keys.delete(lockKey);
      loadingRequests.active.delete(requestId);
      if (button) {
        button.disabled = false;
        button.removeAttribute("aria-busy");
      }
      renderLoadingIndicator();
    }
  }

  function iconSvg(path) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  }

  function renderCollections(filter = "") {
    const grid = $("#collectionsGrid");
    const collections = state.collections.filter((item) =>
      item.name.toLowerCase().includes(filter.trim().toLowerCase())
    );
    if (!collections.length) {
      if (state.collections.length && filter.trim()) {
        grid.innerHTML = `<div class="empty-state"><div><h3>No matching collections</h3></div></div>`;
      } else {
        grid.innerHTML = `<div class="empty-state"><div><h3>No Collections Yet</h3><button class="btn btn-yellow mt-3" id="firstCreateButton">＋ Create Your First Collection</button></div></div>`;
        $("#firstCreateButton")?.addEventListener("click", () => modals.collection.show());
      }
      return;
    }
    grid.innerHTML = collections.map((collection) => `
      <article class="collection-card" data-id="${escapeHtml(collection.id)}" tabindex="0" role="button">
        <div class="folder-tab" style="background:${escapeHtml(collection.color)}" aria-hidden="true"></div>
        <div class="folder-body">
          <button class="collection-card-menu" type="button" data-collection-menu="${escapeHtml(collection.id)}" aria-label="Actions for ${escapeHtml(collection.name)}">•••</button>
          <div class="collection-card-content">
            <div class="folder-icon-container" style="background:${escapeHtml(collection.color)}">
              ${iconSvg(collection.icon || icons[0])}
            </div>
            <p class="collection-count">${state.files.filter((file) => file.collectionId === collection.id).length} files</p>
            <h3 class="collection-name">${escapeHtml(collection.name)}</h3>
          </div>
        </div>
      </article>
    `).join("");

    $$(".collection-card", grid).forEach((card) => {
      card.addEventListener("click", (event) => {
        if (event.target.closest("[data-collection-menu]")) return;
        openCollection(card.dataset.id);
      });
      card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") openCollection(card.dataset.id);
      });
    });
    $$("[data-collection-menu]", grid).forEach((button) => {
      button.addEventListener("click", async (event) => {
        event.stopPropagation();
        const collection = state.collections.find((item) => item.id === button.dataset.collectionMenu);
        const action = prompt('Type "rename" to rename this collection or "delete" to delete it:', "rename");
        if (action === null) return;
        if (action.trim().toLowerCase() === "rename") {
          const name = prompt("New collection name:", collection.name);
          if (name === null) return;
          const trimmedName = name.trim();
          if (!trimmedName) {
            toast("Collection name cannot be empty", "error");
            return;
          }
          if (state.collections.some((item) => item.id !== collection.id && item.name.toLowerCase() === trimmedName.toLowerCase())) {
            toast("A collection with this name already exists", "error");
            return;
          }
          await renameCollection(collection.id, trimmedName, button);
        } else if (action.trim().toLowerCase() === "delete") {
          askConfirm(`Delete "${collection.name}" and all its files and records?`, async (confirmButton) => {
            await deleteCollection(collection.id, confirmButton);
          });
        } else {
          toast('Choose "rename" or "delete"', "error");
        }
      });
    });
  }

  function openCollection(collectionId) {
    state.currentCollectionId = collectionId;
    const collection = state.collections.find((item) => item.id === collectionId);
    if (!collection) return;
    $(".app-header").classList.add("d-none");
    $("#dashboardView").classList.add("d-none");
    $("#collectionView").classList.remove("d-none");
    $("#collectionTitle").textContent = collection.name;
    $("#collectionHeaderIcon").style.background = collection.color;
    $("#collectionHeaderIcon").innerHTML = iconSvg(collection.icon || icons[0]);
    renderFiles();
  }

  function renderFiles() {
    const container = $("#filesContainer");
    const files = state.files.filter((file) => file.collectionId === state.currentCollectionId);
    if (!files.length) {
      container.innerHTML = `<div class="empty-state"><div><h3>No Files Yet</h3><button class="btn btn-yellow mt-3" id="emptyCreateFile">＋ Create New File</button></div></div>`;
      $("#emptyCreateFile").addEventListener("click", () => modals.file.show());
      return;
    }
    container.innerHTML = files.map(renderFileSection).join("");
  }

  function renderFileSection(file) {
    const records = state.records.filter((record) => record.fileId === file.id);
    return `
      <section class="file-section" data-file-id="${escapeHtml(file.id)}">
        <div class="file-mobile-header">
          <span class="file-name">File: ${escapeHtml(file.title)}</span>
          <button class="btn btn-yellow mobile-add-row" type="button" data-add-row="${escapeHtml(file.id)}" aria-label="Add New Row">
            <span aria-hidden="true">＋</span> Add New Row
          </button>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead><tr>${file.columns.map((column) => `<th>${escapeHtml(column.name)}</th>`).join("")}<th>Actions</th></tr></thead>
            <tbody>
              ${records.length ? records.map((record) => renderRow(file, record)).join("") :
                `<tr><td colspan="${file.columns.length + 1}" class="text-center py-4">No records yet</td></tr>`}
            </tbody>
          </table>
        </div>
        <div class="file-footer">
          <span class="file-name">File Name: ${escapeHtml(file.title)}</span>
          <div class="file-actions">
            <button class="circle-action" type="button" data-formula-file="${escapeHtml(file.id)}" title="Formula Builder" aria-label="Formula Builder">
              <svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M7 7h10M8 11h2M14 11h2M8 15h2M14 15h2M8 19h2M14 19h2"/></svg>
            </button>
            <button class="circle-action" type="button" data-edit-file="${escapeHtml(file.id)}" title="Edit File" aria-label="Edit File">
              <svg viewBox="0 0 24 24"><path d="M4 20h4l11-11-4-4L4 16zM13 7l4 4"/></svg>
            </button>
            <button class="circle-action" type="button" data-delete-file="${escapeHtml(file.id)}" title="Delete File" aria-label="Delete File">
              <svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13"/></svg>
            </button>
            <button class="circle-action" type="button" data-download-file="${escapeHtml(file.id)}" title="Download" aria-label="Download">
              <svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg>
            </button>
            <button class="circle-action primary" type="button" data-add-row="${escapeHtml(file.id)}" title="Add New Row" aria-label="Add New Row">＋</button>
          </div>
        </div>
      </section>`;
  }

  function renderRow(file, record) {
    const isEditing = state.editingRowId === record.id;
    const values = isEditing ? record.draftValues : record.values;
    return `<tr data-row-id="${escapeHtml(record.id)}">
      ${file.columns.map((column) => `<td>${isEditing
        ? `<input data-edit-value="${escapeHtml(column.id)}" value="${escapeHtml(values[column.id] || "")}" aria-label="${escapeHtml(column.name)}">`
        : escapeHtml(values[column.id] || "")}</td>`).join("")}
      <td class="row-actions">
        <div class="row-action-buttons">${isEditing
          ? `<button class="small-action" type="button" data-save-row="${escapeHtml(record.id)}" aria-label="Save record" title="Save"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 9.5 17 19 7"/></svg></button><button class="small-action" type="button" data-cancel-row="${escapeHtml(record.id)}" aria-label="Cancel editing" title="Cancel"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>`
          : `<button class="small-action" type="button" data-edit-row="${escapeHtml(record.id)}" aria-label="Edit record" title="Edit"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l11-11-4-4L4 16zM13 7l4 4"/></svg></button><button class="small-action delete" type="button" data-delete-row="${escapeHtml(record.id)}" aria-label="Delete record" title="Delete"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13"/></svg></button>`}
        </div>
      </td>
    </tr>`;
  }

  function wireFileEvents() {
    $("#filesContainer").addEventListener("click", async (event) => {
      const editRow = event.target.closest("[data-edit-row]");
      const cancelRow = event.target.closest("[data-cancel-row]");
      const saveRow = event.target.closest("[data-save-row]");
      const deleteRow = event.target.closest("[data-delete-row]");
      const addRowButton = event.target.closest("[data-add-row]");
      const editFile = event.target.closest("[data-edit-file]");
      const deleteFile = event.target.closest("[data-delete-file]");
      const downloadFile = event.target.closest("[data-download-file]");
      const formulaFile = event.target.closest("[data-formula-file]");

      if (editRow) startRowEdit(editRow.dataset.editRow);
      if (cancelRow) cancelRowEdit(cancelRow.dataset.cancelRow);
      if (saveRow) await saveRowEdit(saveRow.dataset.saveRow, saveRow);
      if (deleteRow) await deleteRowConfirmation(deleteRow.dataset.deleteRow);
      if (addRowButton) await addRow(addRowButton.dataset.addRow);
      if (editFile) openEditFile(editFile.dataset.editFile);
      if (deleteFile) {
        const file = state.files.find((item) => item.id === deleteFile.dataset.deleteFile);
        askConfirm(`Delete "${file.title}" and all records?`, (confirmButton) => deleteFileById(file.id, confirmButton));
      }
      if (downloadFile) openDownloadReport(downloadFile.dataset.downloadFile);
      if (formulaFile) openFormulaBuilder(formulaFile.dataset.formulaFile);
    });
  }

  function startRowEdit(rowId) {
    const record = state.records.find((item) => item.id === rowId);
    record.draftValues = { ...record.values };
    state.editingRowId = rowId;
    renderFiles();
  }

  function cancelRowEdit(rowId) {
    const record = state.records.find((item) => item.id === rowId);
    if (state.pendingRows.has(rowId)) {
      state.pendingRows.delete(rowId);
      state.records = state.records.filter((item) => item.id !== rowId);
      state.editingRowId = null;
      renderFiles();
      return;
    }
    delete record.draftValues;
    state.editingRowId = null;
    renderFiles();
  }

  async function saveRowEdit(rowId, button) {
    const record = state.records.find((item) => item.id === rowId);
    const row = $(`[data-row-id="${CSS.escape(rowId)}"]`);
    const values = {};
    $$("[data-edit-value]", row).forEach((input) => { values[input.dataset.editValue] = input.value.trim(); });
    const file = state.files.find((item) => item.id === record.fileId);
    if (file) recalculateRecord(file, { values });
    if (!Object.values(values).some((value) => value !== "")) {
      toast("Enter at least one cell value before saving a row", "error");
      return;
    }
    const isNewRow = state.pendingRows.has(rowId);
    const result = await syncPayload(isNewRow ? "addRow" : "editRow", { record: { ...record, values } }, {
      button,
      message: "Saving...",
      lockKey: `saveRow:${rowId}`
    });
    if (!result) return;
    if (isNewRow) {
      state.pendingRows.delete(rowId);
      if (result && typeof result === "object" && result.id) record.id = result.id;
    }
    record.values = values;
    delete record.draftValues;
    state.editingRowId = null;
    renderFiles();
    toast("Row updated");
  }

  async function deleteRowConfirmation(rowId) {
    askConfirm("Delete this row?", async (button) => {
      if (!await syncPayload("deleteRow", { rowId }, {
        button,
        message: "Deleting...",
        lockKey: `deleteRow:${rowId}`
      })) return;
      const deletedRecord = state.records.find((record) => record.id === rowId);
      const deletedRowNumber = rowSheetNumber(rowId, deletedRecord.fileId);
      state.records = state.records.filter((record) => record.id !== rowId);
      state.records.forEach((record) => {
        if (record.fileId !== deletedRecord.fileId || state.pendingRows.has(record.id)) return;
        const rowNumber = rowSheetNumber(record.id, record.fileId);
        if (rowNumber > deletedRowNumber) record.id = `row_${record.fileId}_${rowNumber - 1}`;
      });
      renderFiles();
      toast("Row deleted");
    });
  }

  function rowSheetNumber(rowId, fileId) {
    const prefix = `row_${fileId}_`;
    if (!rowId.startsWith(prefix)) return 0;
    const rowNumber = Number(rowId.slice(prefix.length));
    return Number.isInteger(rowNumber) ? rowNumber : 0;
  }

  async function addRow(fileId) {
    const file = state.files.find((item) => item.id === fileId);
    const record = { id: uid("row"), fileId, collectionId: file.collectionId, values: {} };
    file.columns.forEach((column) => { record.values[column.id] = ""; });
    state.records.push(record);
    state.pendingRows.add(record.id);
    state.editingRowId = record.id;
    record.draftValues = { ...record.values };
    renderFiles();
  }

  function askConfirm(message, callback, options = {}) {
    $("#confirmMessage").textContent = message;
    $("#confirmModalTitle").textContent = options.title || "Confirm";
    $("#confirmAction").textContent = options.actionLabel || "Delete";
    $("#confirmAction").className = options.actionClass || "btn btn-danger";
    confirmCallback = callback;
    modals.confirm.show();
  }

  async function deleteCollection(collectionId, button) {
    if (!await syncPayload("deleteCollection", { collectionId }, {
      button,
      message: "Deleting...",
      lockKey: `deleteCollection:${collectionId}`
    })) return;
    const removedRows = state.records.filter((record) => record.collectionId === collectionId);
    removedRows.forEach((record) => state.pendingRows.delete(record.id));
    if (removedRows.some((record) => record.id === state.editingRowId)) state.editingRowId = null;
    state.collections = state.collections.filter((item) => item.id !== collectionId);
    state.files = state.files.filter((file) => file.collectionId !== collectionId);
    state.records = state.records.filter((record) => record.collectionId !== collectionId);
    state.currentCollectionId = null;
    $(".app-header").classList.remove("d-none");
    $("#collectionView").classList.add("d-none");
    $("#dashboardView").classList.remove("d-none");
    renderCollections();
    toast("Collection deleted");
  }

  async function deleteFileById(fileId, button) {
    if (!await syncPayload("deleteFile", { fileId }, {
      button,
      message: "Deleting...",
      lockKey: `deleteFile:${fileId}`
    })) return;
    const removedRows = state.records.filter((record) => record.fileId === fileId);
    removedRows.forEach((record) => state.pendingRows.delete(record.id));
    if (removedRows.some((record) => record.id === state.editingRowId)) state.editingRowId = null;
    state.files = state.files.filter((file) => file.id !== fileId);
    state.records = state.records.filter((record) => record.fileId !== fileId);
    renderFiles();
    toast("File deleted");
  }

  function renderColumnInputs(count) {
    const container = $("#columnNameInputs");
    const safeCount = Math.max(1, Math.min(20, Number(count) || 1));
    container.innerHTML = Array.from({ length: safeCount }, (_, index) => `
      <div>
        <label for="newColumnName${index}">Name of Column ${index + 1}</label>
        <input class="form-control" id="newColumnName${index}" maxlength="60" required>
      </div>`).join("");
  }

  function openEditFile(fileId) {
    state.editingFileId = fileId;
    const file = state.files.find((item) => item.id === fileId);
    state.editingFileSnapshot = {
      file: { title: file.title, columns: file.columns.map((column) => ({ ...column })) },
      records: state.records.filter((record) => record.fileId === fileId)
        .map((record) => ({ id: record.id, values: { ...record.values } }))
    };
    $("#editFileTitle").value = file.title;
    renderEditColumns(file);
    modals.editFile.show();
  }

  function restoreEditFileSnapshot() {
    const snapshot = state.editingFileSnapshot;
    const file = state.files.find((item) => item.id === state.editingFileId);
    if (!snapshot || !file) return;
    file.title = snapshot.file.title;
    file.columns = snapshot.file.columns;
    snapshot.records.forEach((saved) => {
      const record = state.records.find((item) => item.id === saved.id);
      if (record) record.values = saved.values;
    });
    state.editingFileSnapshot = null;
  }

  function renderEditColumns(file) {
    $("#editColumns").innerHTML = file.columns.map((column, index) => `
      <div class="edit-column-row" data-edit-column-id="${escapeHtml(column.id)}">
        <input class="form-control" value="${escapeHtml(column.name)}" maxlength="60" data-column-name="${escapeHtml(column.id)}" aria-label="Column ${index + 1}">
        <button type="button" class="btn btn-outline-danger btn-sm" data-remove-column="${escapeHtml(column.id)}" ${file.columns.length <= 1 ? "disabled" : ""}>Delete</button>
      </div>`).join("");
  }

  async function syncPayload(action, payload, options = {}) {
    if (state.backendOutOfSync) {
      toast("The saved data could not be refreshed. Reload the page before making more changes.", "error");
      return false;
    }
    if (!window.APP_CONFIG?.API_URL?.trim()) return true;
    const message = options.message || (action === "readAll"
      ? "Loading..."
      : action.startsWith("create")
        ? "Creating..."
        : action.startsWith("delete")
          ? "Deleting..."
          : "Saving...");
    const lockKey = options.lockKey || `${action}:${payload.collectionId || payload.fileId || payload.record?.id || ""}`;
    return withLoading(options.button, message, lockKey, () => api.request(action, payload));
  }

  async function refreshBackendData(button) {
    if (!window.APP_CONFIG?.API_URL?.trim()) return true;
    const pendingRows = state.records.filter((record) => state.pendingRows.has(record.id))
      .map((record) => ({ ...record, values: { ...record.values }, draftValues: { ...record.draftValues } }));
    const refreshed = await withLoading(button, "Loading...", "readAll", async () => {
      await api.readAll();
      state.records.push.apply(state.records, pendingRows);
      state.backendOutOfSync = false;
      return true;
    });
    if (!refreshed) {
      state.backendOutOfSync = true;
      return false;
    }
    return true;
  }

  async function renameCollection(collectionId, name, button) {
    if (!await syncPayload("renameCollection", { collectionId, name }, {
      button,
      message: "Saving...",
      lockKey: `renameCollection:${collectionId}`
    })) return;
    const collection = state.collections.find((item) => item.id === collectionId);
    if (!collection) return;
    collection.name = name;
    if (state.currentCollectionId === collectionId) $("#collectionTitle").textContent = name;
    renderCollections($("#collectionSearch").value);
    toast("Collection renamed");
  }

  let formulaFileId = null;
  let downloadFileId = null;

  function parseNumericValue(value) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (value == null || String(value).trim() === "") return null;
    const cleaned = String(value).trim().replace(/,/g, "");
    const number = Number(cleaned);
    return Number.isFinite(number) ? number : null;
  }

  function formatCalculatedValue(value) {
    if (!Number.isFinite(value)) return "";
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(10)));
  }

  function recalculateRecord(file, record) {
    const config = state.configs[file.id]?.formula;
    if (!config) return;
    const column1 = file.columns.find((column) => column.name.toLowerCase() === String(config.column1Name || "").toLowerCase());
    const column2 = file.columns.find((column) => column.name.toLowerCase() === String(config.column2Name || "").toLowerCase());
    const result = file.columns.find((column) => column.name.toLowerCase() === String(config.resultName || "").toLowerCase());
    if (!column1 || !column2 || !result) return;
    const value1 = parseNumericValue(record.values[column1.id]);
    const value2 = parseNumericValue(record.values[column2.id]);
    let calculated = null;
    if (value1 != null && value2 != null) {
      if (config.operation === "+") calculated = value1 + value2;
      if (config.operation === "-") calculated = value1 - value2;
      if (config.operation === "*") calculated = value1 * value2;
      if (config.operation === "/" && value2 !== 0) calculated = value1 / value2;
    }
    record.values[result.id] = calculated == null ? "" : formatCalculatedValue(calculated);
  }

  function openFormulaBuilder(fileId) {
    const file = state.files.find((item) => item.id === fileId);
    if (!file) return;
    formulaFileId = fileId;
    const suggestions = file.columns.map((column) =>
      `<option value="${escapeHtml(column.name)}"></option>`
    ).join("");
    $("#formulaColumn1List").innerHTML = suggestions;
    $("#formulaColumn2List").innerHTML = suggestions;
    $("#formulaColumn1").value = "";
    $("#formulaColumn2").value = "";
    $("#formulaResultName").value = "";
    $$("input[name='formulaOperation']").forEach((input) => { input.checked = input.value === "+"; });
    modals.formula.show();
  }

  function openDownloadReport(fileId) {
    const file = state.files.find((item) => item.id === fileId);
    if (!file) return;
    downloadFileId = fileId;
    $("#downloadFileName").textContent = file.title;
    $$("input[name='reportType']").forEach((input) => { input.checked = input.value === "daily"; });
    const saved = state.configs[fileId]?.summary;
    const rows = Array.isArray(saved) && saved.length ? saved : [{ enabled: true, sourceName: "", calculation: "SUM", name: "" }];
    renderSummaryRows(file, rows);
    updateSummarySettings();
    modals.download.show();
  }

  function renderSummaryRows(file, rows) {
    const options = file.columns.map((column) =>
      `<option value="${escapeHtml(column.name)}">${escapeHtml(column.name)}</option>`
    ).join("");
    $("#summaryRows").innerHTML = rows.map((row, index) => `
      <div class="summary-row" data-summary-index="${index}">
        <input type="checkbox" class="summary-enabled" ${row.enabled === false ? "" : "checked"} aria-label="Enable summary column ${index + 1}">
        <div class="summary-source">
          <label>Source Column</label>
          <input class="form-control summary-source-input" list="summarySourceList${index}" value="${escapeHtml(row.sourceName || "")}" maxlength="60" required>
          <datalist id="summarySourceList${index}">${options}</datalist>
        </div>
        <div class="summary-calc">
          <label>Calculation</label>
          <select class="form-select summary-calculation">
            ${["SUM","AVERAGE","MIN","MAX","COUNT"].map((calculation) => `<option ${row.calculation === calculation ? "selected" : ""}>${calculation}</option>`).join("")}
          </select>
        </div>
        <div class="summary-name">
          <label>Summary Name</label>
          <input class="form-control summary-name-input" value="${escapeHtml(row.name || "")}" maxlength="60" required>
        </div>
        <button type="button" class="summary-remove" data-remove-summary="${index}" title="Remove" aria-label="Remove summary column">×</button>
      </div>`).join("");
    updateSummaryMessage();
  }

  function getSummaryRows() {
    return $$(".summary-row", $("#summaryRows")).map((row) => ({
      enabled: $(".summary-enabled", row).checked,
      sourceName: $(".summary-source-input", row).value.trim(),
      calculation: $(".summary-calculation", row).value,
      name: $(".summary-name-input", row).value.trim()
    }));
  }

  function updateSummaryMessage() {
    const count = getSummaryRows().filter((row) => row.enabled).length;
    const reportType = $("input[name='reportType']:checked")?.value === "complete" ? "Complete Report" : "Monthly Summary";
    $("#summaryMessage").textContent = `Selected ${reportType} with ${count} ${count === 1 ? "column" : "columns"}.`;
  }

  function updateSummarySettings() {
    const reportType = $("input[name='reportType']:checked")?.value || "daily";
    $("#summarySettings").hidden = reportType === "daily";
    updateSummaryMessage();
  }

  function calculateSummary(file, recordValues, sourceName, calculation) {
    const column = file.columns.find((item) => item.name.toLowerCase() === sourceName.toLowerCase());
    if (!column) return "";
    const values = recordValues.map((record) => parseNumericValue(record.values[column.id]));
    if (calculation === "COUNT") return String(recordValues.filter((record) =>
      record.values[column.id] != null && String(record.values[column.id]).trim() !== ""
    ).length);
    const numeric = values.filter((value) => value != null);
    if (!numeric.length) return "";
    if (calculation === "SUM") return formatCalculatedValue(numeric.reduce((total, value) => total + value, 0));
    if (calculation === "AVERAGE") return formatCalculatedValue(numeric.reduce((total, value) => total + value, 0) / numeric.length);
    if (calculation === "MIN") return formatCalculatedValue(Math.min(...numeric));
    if (calculation === "MAX") return formatCalculatedValue(Math.max(...numeric));
    return "";
  }

  async function downloadPDF(file, reportType, summaryRows) {
    if (!window.jspdf) {
      toast("PDF library could not load", "error");
      return;
    }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({
      orientation: reportType === "daily" && file.columns.length > 5 ? "landscape" : "portrait"
    });
    let startY = 18;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.text(file.title, 14, startY);
    startY += 10;

    if (reportType === "daily" || reportType === "complete") {
      doc.setFontSize(12);
      doc.text("Daily Records", 14, startY);
      startY += 5;
      const records = state.records
        .filter((record) => record.fileId === file.id)
        .map((record) => {
          recalculateRecord(file, record);
          return record;
        });
      doc.autoTable({
        startY,
        head: [file.columns.map((column) => column.name)],
        body: records.map((record) => file.columns.map((column) => record.values[column.id] || "")),
        theme: "grid",
        styles: { fontSize: 9, textColor: [23,23,23], lineColor: [23,23,23], lineWidth: .25 },
        headStyles: { fillColor: [255,216,77], textColor: [23,23,23], fontStyle: "bold" }
      });
      startY = doc.lastAutoTable.finalY + 12;
    }

    if (reportType === "monthly" || reportType === "complete") {
      doc.setFontSize(12);
      doc.text("Monthly Summary", 14, startY);
      startY += 5;
      const records = state.records.filter((record) => record.fileId === file.id);
      const summaryBody = summaryRows.map((row) => [
        row.name,
        calculateSummary(file, records, row.sourceName, row.calculation)
      ]);
      doc.autoTable({
        startY,
        head: [["Summary", "Result"]],
        body: summaryBody,
        theme: "grid",
        styles: { fontSize: 9, textColor: [23,23,23], lineColor: [23,23,23], lineWidth: .25 },
        headStyles: { fillColor: [255,216,77], textColor: [23,23,23], fontStyle: "bold" }
      });
    }

    const safeName = file.title.replace(/[^a-z0-9]+/gi, "-").replace(/(^-|-$)/g, "") || "report";
    doc.save(`${safeName}-${reportType}.pdf`);
  }

  async function initialize() {
    initializeModals();
    wireFileEvents();

    $("#homeButton").addEventListener("click", () => {
      state.currentCollectionId = null;
      $(".app-header").classList.remove("d-none");
      $("#collectionView").classList.add("d-none");
      $("#dashboardView").classList.remove("d-none");
    });
    $("#backToDashboard").addEventListener("click", () => $("#homeButton").click());
    $("#newCollectionButton").addEventListener("click", () => modals.collection.show());
    $("#newFileButton").addEventListener("click", () => modals.file.show());
    $("#searchForm").addEventListener("submit", (event) => {
      event.preventDefault();
      renderCollections($("#collectionSearch").value);
    });
    $("#collectionSearch").addEventListener("input", (event) => renderCollections(event.target.value));

    $("#confirmAction").addEventListener("click", async () => {
      const callback = confirmCallback;
      confirmCallback = null;
      modals.confirm.hide();
      if (callback) await callback($("#confirmAction"));
    });

    $("#editFileModal").addEventListener("hidden.bs.modal", () => {
      if (state.editingFileSnapshot) {
        restoreEditFileSnapshot();
        renderFiles();
      }
    });

    $("#formulaForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const file = state.files.find((item) => item.id === formulaFileId);
      if (!file) return;
      const column1Name = $("#formulaColumn1").value.trim();
      const column2Name = $("#formulaColumn2").value.trim();
      const resultName = $("#formulaResultName").value.trim();
      const operation = $("input[name='formulaOperation']:checked")?.value;
      const column1 = file.columns.find((column) => column.name.toLowerCase() === column1Name.toLowerCase());
      const column2 = file.columns.find((column) => column.name.toLowerCase() === column2Name.toLowerCase());
      if (!column1Name || !column2Name || !resultName) {
        toast("Enter both source columns and a resulting column name", "error");
        return;
      }
      if (!column1 || !column2) {
        toast("Both source columns must exist in this file", "error");
        return;
      }
      if (!operation) {
        toast("Select one operation", "error");
        return;
      }
      let resultColumn = file.columns.find((column) => column.name.toLowerCase() === resultName.toLowerCase());
      const applyFormula = async () => {
        if (!resultColumn) {
          resultColumn = { id: uid("column"), name: resultName };
          file.columns.push(resultColumn);
          if (!await syncPayload("editFile", { file }, {
            message: "Applying formula...",
            lockKey: `editFile:${file.id}`
          })) {
            file.columns = file.columns.filter((column) => column.id !== resultColumn.id);
            return;
          }
        }
        const config = { column1Name: column1.name, column2Name: column2.name, operation, resultName: resultColumn.name };
        if (!await syncPayload("saveFileConfig", { fileId: file.id, type: "formula", config }, {
          message: "Saving formula...",
          lockKey: `saveFormula:${file.id}`
        })) return;
        state.configs[file.id] = state.configs[file.id] || {};
        state.configs[file.id].formula = config;
        for (const record of state.records.filter((item) => item.fileId === file.id)) {
          recalculateRecord(file, record);
          if (!state.pendingRows.has(record.id) && Object.values(record.values).some((value) => value !== "")) {
            await syncPayload("editRow", { record: { ...record, values: { ...record.values } } }, {
              message: "Calculating rows...",
              lockKey: `editFormulaRow:${record.id}`
            });
          }
        }
        modals.formula.hide();
        renderFiles();
        toast("Formula applied");
      };
      const existingConfig = state.configs[file.id]?.formula;
      if (resultColumn || existingConfig) {
        askConfirm(
          `Are you sure you want to update the existing formula for "${resultName}"?`,
          () => applyFormula(),
          { title: "Confirm Formula Update", actionLabel: "Update", actionClass: "btn btn-yellow" }
        );
      } else {
        await applyFormula();
      }
    });

    $("#summaryRows").addEventListener("change", (event) => {
      if (event.target.matches(".summary-enabled, .summary-source-input, .summary-calculation, .summary-name-input")) updateSummaryMessage();
    });
    $("#summaryRows").addEventListener("input", updateSummaryMessage);
    $$("input[name='reportType']").forEach((input) => input.addEventListener("change", updateSummarySettings));
    $("#addSummaryRow").addEventListener("click", () => {
      const file = state.files.find((item) => item.id === downloadFileId);
      if (!file) return;
      const current = getSummaryRows();
      current.push({ enabled: true, sourceName: "", calculation: "SUM", name: "" });
      renderSummaryRows(file, current);
    });
    $("#summaryRows").addEventListener("click", (event) => {
      const remove = event.target.closest("[data-remove-summary]");
      if (!remove) return;
      const file = state.files.find((item) => item.id === downloadFileId);
      if (!file) return;
      const current = getSummaryRows();
      current.splice(Number(remove.dataset.removeSummary), 1);
      if (!current.length) current.push({ enabled: true, sourceName: "", calculation: "SUM", name: "" });
      renderSummaryRows(file, current);
    });
    $("#downloadReportButton").addEventListener("click", async (event) => {
      const file = state.files.find((item) => item.id === downloadFileId);
      if (!file) return;
      const reportType = $("input[name='reportType']:checked")?.value;
      if (!reportType) {
        toast("Select a report type", "error");
        return;
      }
      let summaryRows = [];
      if (reportType !== "daily") {
        summaryRows = getSummaryRows().filter((row) => row.enabled);
        if (!summaryRows.length) {
          toast("Add at least one enabled summary column", "error");
          return;
        }
        for (const row of summaryRows) {
          if (!row.sourceName || !row.name) {
            toast("Complete every enabled summary configuration", "error");
            return;
          }
          if (!file.columns.some((column) => column.name.toLowerCase() === row.sourceName.toLowerCase())) {
            toast(`Source column "${row.sourceName}" does not exist`, "error");
            return;
          }
        }
        if (!await syncPayload("saveFileConfig", {
          fileId: file.id,
          type: "summary",
          config: getSummaryRows()
        }, {
          button: event.currentTarget,
          message: "Saving report settings...",
          lockKey: `saveSummary:${file.id}`
        })) return;
        state.configs[file.id] = state.configs[file.id] || {};
        state.configs[file.id].summary = getSummaryRows();
      }
      await downloadPDF(file, reportType, summaryRows);
      modals.download.hide();
    });

    $("#collectionForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = $("#collectionName").value.trim();
      if (!name) return;
      if (state.collections.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
        toast("A collection with this name already exists", "error");
        return;
      }
      const index = state.collections.length % colors.length;
      const collection = { id: uid("collection"), name, color: colors[index], icon: icons[index % icons.length] };
      const button = event.submitter || $("button[type='submit']", event.currentTarget);
      if (!await syncPayload("createCollection", { collection }, {
        button,
        message: "Creating...",
        lockKey: "createCollection"
      })) return;
      state.collections.push(collection);
      $("#collectionForm").reset();
      modals.collection.hide();
      renderCollections();
      toast("Collection created");
    });

    $("#columnCount").addEventListener("input", (event) => renderColumnInputs(event.target.value));
    renderColumnInputs(3);
    $("#fileForm").addEventListener("submit", async (event) => {
      event.preventEvent?.();
      event.preventDefault();
      const title = $("#fileTitle").value.trim();
      if (!title) return;
      if (state.files.some((item) => item.collectionId === state.currentCollectionId && item.title.toLowerCase() === title.toLowerCase())) {
        toast("A file with this title already exists", "error");
        return;
      }
      const inputs = $$("input", $("#columnNameInputs"));
      const names = inputs.map((input) => input.value.trim());
      if (names.some((name) => !name)) {
        toast("Enter a name for every column", "error");
        return;
      }
      const columns = names.map((name) => ({ id: uid("column"), name }));
      const file = { id: uid("file"), collectionId: state.currentCollectionId, title, columns };
      const button = event.submitter || $("button[type='submit']", event.currentTarget);
      const result = await syncPayload("createFile", { file }, {
        button,
        message: "Creating...",
        lockKey: `createFile:${file.collectionId}`
      });
      if (!result) return;
      if (result && typeof result === "object" && result.columns) file.columns = result.columns;
      state.files.push(file);
      $("#fileForm").reset();
      $("#columnCount").value = 3;
      renderColumnInputs(3);
      modals.file.hide();
      renderFiles();
      toast("File created");
    });

    $("#addColumnButton").addEventListener("click", () => {
      const file = state.files.find((item) => item.id === state.editingFileId);
      const name = prompt("Enter the new column name:");
      if (!name?.trim()) return;
      if (file.columns.some((column) => column.name.toLowerCase() === name.trim().toLowerCase())) {
        toast("Column names must be unique", "error");
        return;
      }
      file.columns.push({ id: uid("column"), name: name.trim() });
      renderEditColumns(file);
    });

    $("#editColumns").addEventListener("click", (event) => {
      const removeButton = event.target.closest("[data-remove-column]");
      if (!removeButton) return;
      const file = state.files.find((item) => item.id === state.editingFileId);
      if (file.columns.length <= 1) return;
      const column = file.columns.find((item) => item.id === removeButton.dataset.removeColumn);
      askConfirm(`Delete the "${column.name}" column?`, () => {
        file.columns = file.columns.filter((item) => item.id !== column.id);
        state.records.forEach((record) => {
          if (record.fileId === file.id) delete record.values[column.id];
        });
        modals.confirm.hide();
        renderEditColumns(file);
      });
    });

    $("#editFileForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const file = state.files.find((item) => item.id === state.editingFileId);
      if (state.records.some((record) => record.fileId === file.id && state.pendingRows.has(record.id))) {
        toast("Save or cancel the new row before editing this file", "error");
        return;
      }
      const title = $("#editFileTitle").value.trim();
      if (!title) return;
      const nameInputs = $$("[data-column-name]", $("#editColumns"));
      const names = nameInputs.map((input) => input.value.trim());
      if (names.some((name) => !name) || new Set(names.map((name) => name.toLowerCase())).size !== names.length) {
        toast("Use unique, non-empty column names", "error");
        return;
      }
      if (state.files.some((item) => item.id !== file.id && item.collectionId === file.collectionId && item.title.toLowerCase() === title.toLowerCase())) {
        toast("A file with this title already exists", "error");
        return;
      }
      file.title = title;
      nameInputs.forEach((input) => {
        const column = file.columns.find((item) => item.id === input.dataset.columnName);
        if (column) column.name = input.value.trim();
      });
      const button = event.submitter || $("button[type='submit']", event.currentTarget);
      if (!await syncPayload("editFile", { file }, {
        button,
        message: "Saving...",
        lockKey: `editFile:${file.id}`
      })) {
        restoreEditFileSnapshot();
        renderEditColumns(file);
        return;
      }
      state.editingFileSnapshot = null;
      const refreshed = await refreshBackendData(button);
      modals.editFile.hide();
      renderFiles();
      if (refreshed) toast("File updated");
    });

    if (window.APP_CONFIG?.API_URL?.trim()) {
      await withLoading(null, "Loading...", "readAll", () => api.readAll());
    }
    if (!window.APP_CONFIG?.API_URL?.trim()) {
      toast("Demo mode: configure config.js to enable Google Sheets");
    }
    renderCollections();
  }

  document.addEventListener("DOMContentLoaded", initialize);
})();
