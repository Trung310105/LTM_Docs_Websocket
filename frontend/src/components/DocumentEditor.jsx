import { useCallback, useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import {
  applyAwarenessUpdate,
  Awareness,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";

import {
  API_URL,
  WS_URL,
  getErrorMessage,
  request,
} from "../api/client.js";
import CollaborativeCanvas from "./editor/CollaborativeCanvas.jsx";
import { colorForUser } from "./editor/extensions.jsx";
import { documentPreview } from "../utils/document.js";

const YJS_SNAPSHOT_PREFIX = Uint8Array.from([73, 68, 79, 67, 83, 78, 65, 80]);

function encodeYjsSnapshot(yDoc) {
  const update = Y.encodeStateAsUpdate(yDoc);
  const snapshot = new Uint8Array(YJS_SNAPSHOT_PREFIX.length + update.length);
  snapshot.set(YJS_SNAPSHOT_PREFIX);
  snapshot.set(update, YJS_SNAPSHOT_PREFIX.length);
  return snapshot;
}

// Chức năng: Thực hiện `awarenessPayload` (awareness Payload) trong ứng dụng.
function awarenessPayload(awareness, clientIds) {
  return JSON.stringify({
    type: "awareness",
    update: Array.from(encodeAwarenessUpdate(awareness, clientIds)),
  });
}

// Chức năng: Thực hiện `versionDate` (version Date) trong ứng dụng.
function versionDate(value) {
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

// Chức năng: Chuẩn bị hoặc chuyển đổi `DocumentEditor` (Document Editor) trong ứng dụng.
export default function DocumentEditor({
  document,
  token,
  username,
  onDocumentUpdated,
  isOwner,
  formatting,
  onFormattingChange,
  onAuthenticationExpired,
}) {
  const [connection, setConnection] = useState("connecting");
  const [apiConnected, setApiConnected] = useState(null);
  const [resettingSync, setResettingSync] = useState(false);
  const [saveState, setSaveState] = useState("saved");
  const [error, setError] = useState("");
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(document.title);
  const [savingTitle, setSavingTitle] = useState(false);
  const [titleError, setTitleError] = useState("");
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyVersions, setHistoryVersions] = useState([]);
  const [selectedVersionId, setSelectedVersionId] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyMessage, setHistoryMessage] = useState("");
  const [restoreRequest, setRestoreRequest] = useState(null);
  const [shareUsername, setShareUsername] = useState("");
  const [shareRole, setShareRole] = useState("viewer");
  const [sharedUsers, setSharedUsers] = useState([]);
  const [loadingShares, setLoadingShares] = useState(false);
  const [permissionBusy, setPermissionBusy] = useState(false);
  const [permissionMessage, setPermissionMessage] = useState("");
  const [syncDoc, setSyncDoc] = useState(null);
  const [syncGeneration, setSyncGeneration] = useState(0);
  const [offlineDraft, setOfflineDraft] = useState(null);
  const [pdfExporting, setPdfExporting] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [participants, setParticipants] = useState([]);
  const [accessRole, setAccessRole] = useState(document.access_role);
  const yDocRef = useRef(null);
  const awarenessRef = useRef(null);
  const socketRef = useRef(null);
  const readyRef = useRef(false);
  const saveTimerRef = useRef(null);
  const saveAbortControllerRef = useRef(null);
  const pendingContentSaveRef = useRef(false);
  const offlineDraftCreatedRef = useRef(false);
  const offlineDraftToSyncRef = useRef(null);
  const hasConnectedRef = useRef(false);
  const reconnectPendingRef = useRef(false);
  const syncResetInProgressRef = useRef(false);
  const latestContentRef = useRef(document.content || "");
  const restoreSequenceRef = useRef(0);
  const onDocumentUpdatedRef = useRef(onDocumentUpdated);
  const documentRef = useRef(document);
  const canEdit = accessRole === "editor";
  const connectionReady = connection === "connected" && apiConnected === true;
  const connectionUsable = connectionReady
    && !resettingSync
    && !reconnectPendingRef.current
    && !offlineDraftCreatedRef.current
    && !(pendingContentSaveRef.current && !hasConnectedRef.current);
  const offlineMode = !connectionReady
    && !resettingSync
    && (
      apiConnected === false
      || connection === "disconnected"
      || (connection === "connecting" && hasConnectedRef.current)
    );
  const canEditLocally = canEdit && (connectionUsable || offlineMode);
  const canEditOnline = canEdit && connectionUsable;
  const offlineDraftKey = `document-offline-draft:${document.id}:${username}`;
  const canEditRef = useRef(canEdit);
  const connectionReadyRef = useRef(connectionUsable);
  onDocumentUpdatedRef.current = onDocumentUpdated;
  documentRef.current = document;
  canEditRef.current = canEdit;
  connectionReadyRef.current = connectionUsable;

  useEffect(() => {
    setAccessRole(document.access_role);
  }, [document.id, document.access_role]);

  useEffect(() => {
    setTitleDraft(document.title);
    setEditingTitle(false);
    setTitleError("");
  }, [document.id, document.title]);

  useEffect(() => {
    latestContentRef.current = document.content || "";
    setHistoryOpen(false);
    setHistoryVersions([]);
    setSelectedVersionId("");
    setHistoryError("");
    setHistoryMessage("");
    setRestoreRequest(null);
    setOfflineDraft(null);
    pendingContentSaveRef.current = false;
    hasConnectedRef.current = false;
    reconnectPendingRef.current = false;
    offlineDraftCreatedRef.current = false;
    syncResetInProgressRef.current = false;
    offlineDraftToSyncRef.current = null;
    setResettingSync(false);
  }, [document.id]);

  useEffect(() => {
    try {
      const savedDraft = window.sessionStorage.getItem(offlineDraftKey);
      setOfflineDraft(savedDraft);
      if (savedDraft) setSaveState("paused");
    } catch (storageError) {
      setError(`Không thể đọc bản nháp local: ${storageError.message}`);
    }
  }, [offlineDraftKey]);

  useEffect(() => {
    if (!permissionsOpen || !isOwner) return undefined;
    let active = true;
    setLoadingShares(true);
    fetch(`${API_URL}/api/documents/${document.id}/shares`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Không thể tải danh sách chia sẻ.");
        return response.json();
      })
      .then((users) => {
        if (active) setSharedUsers(users);
      })
      .catch((loadError) => {
        if (active) setPermissionMessage(loadError.message);
      })
      .finally(() => {
        if (active) setLoadingShares(false);
      });

    return () => {
      active = false;
    };
  }, [document.id, isOwner, permissionsOpen, token]);

  useEffect(() => {
    let active = true;
    let checking = false;
    let controller;
    let timeout;
    setApiConnected(null);

    const checkApiConnection = async () => {
      if (checking) return;
      checking = true;
      const requestController = new AbortController();
      controller = requestController;
      timeout = window.setTimeout(() => requestController.abort(), 5000);
      try {
        const response = await fetch(`${API_URL}/api/documents/${document.id}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
          signal: requestController.signal,
        });
        if (active) setApiConnected(response.ok);
      } catch {
        if (active) setApiConnected(false);
      } finally {
        window.clearTimeout(timeout);
        checking = false;
      }
    };

    const markOffline = () => setApiConnected(false);
    const checkWhenOnline = () => {
      void checkApiConnection();
    };
    const interval = window.setInterval(() => {
      void checkApiConnection();
    }, 5000);

    window.addEventListener("offline", markOffline);
    window.addEventListener("online", checkWhenOnline);
    void checkApiConnection();

    return () => {
      active = false;
      window.clearInterval(interval);
      window.clearTimeout(timeout);
      controller?.abort();
      window.removeEventListener("offline", markOffline);
      window.removeEventListener("online", checkWhenOnline);
    };
  }, [document.id, token]);

  const storeOfflineDraft = useCallback((html) => {
    try {
      window.sessionStorage.setItem(offlineDraftKey, html);
      offlineDraftCreatedRef.current = true;
      setOfflineDraft(html);
    } catch (storageError) {
      setError(`Không thể lưu bản nháp local: ${storageError.message}`);
    }
  }, [offlineDraftKey]);

  const clearOfflineDraft = useCallback(() => {
    try {
      window.sessionStorage.removeItem(offlineDraftKey);
      setOfflineDraft(null);
    } catch (storageError) {
      setError(`Không thể xóa bản nháp local: ${storageError.message}`);
    }
  }, [offlineDraftKey]);

  const saveContent = useCallback((html) => {
    latestContentRef.current = html;
    pendingContentSaveRef.current = true;
    if (!connectionReadyRef.current) {
      storeOfflineDraft(html);
      setSaveState("paused");
      return;
    }

    setSaveState("saving");
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(async () => {
      if (!connectionReadyRef.current) {
        storeOfflineDraft(html);
        setSaveState("paused");
        return;
      }
      const controller = new AbortController();
      saveAbortControllerRef.current = controller;
      try {
        const response = await fetch(`${API_URL}/api/documents/${document.id}`, {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ content: html }),
          signal: controller.signal,
        });
        if (!response.ok) {
          const result = await response.json().catch(() => ({}));
          throw new Error(result.detail || `Lỗi lưu tài liệu (${response.status})`);
        }
        const updated = await response.json();
        pendingContentSaveRef.current = latestContentRef.current !== html;
        setSaveState(pendingContentSaveRef.current ? "saving" : "saved");
        setError("");
        if (!pendingContentSaveRef.current) {
          try {
            const draftToClear = offlineDraftToSyncRef.current ?? html;
            if (window.sessionStorage.getItem(offlineDraftKey) === draftToClear) {
              clearOfflineDraft();
              offlineDraftToSyncRef.current = null;
            }
          } catch (storageError) {
            setError(`Không thể kiểm tra bản nháp local: ${storageError.message}`);
          }
        }
        onDocumentUpdatedRef.current(updated);
      } catch (saveError) {
        if (controller.signal.aborted && !connectionReadyRef.current) {
          storeOfflineDraft(latestContentRef.current);
          setSaveState("paused");
        } else {
          setSaveState("error");
          setError(`Không thể lưu tài liệu: ${saveError.message}`);
        }
      } finally {
        if (saveAbortControllerRef.current === controller) {
          saveAbortControllerRef.current = null;
        }
      }
    }, 650);
  }, [clearOfflineDraft, document.id, offlineDraftKey, storeOfflineDraft, token]);

  useEffect(() => {
    if (!connectionUsable) {
      window.clearTimeout(saveTimerRef.current);
      saveAbortControllerRef.current?.abort();
      if (pendingContentSaveRef.current) {
        storeOfflineDraft(latestContentRef.current);
        setSaveState("paused");
      }
    }
  }, [connectionUsable, storeOfflineDraft]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const versions = await request(
        `/api/documents/${document.id}/history`,
        token,
      );
      setHistoryVersions(versions);
      setSelectedVersionId((current) => (
        versions.some((version) => version.id === current)
          ? current
          : versions[0]?.id || ""
      ));
    } catch (loadError) {
      if (loadError?.status === 401) onAuthenticationExpired();
      setHistoryError(getErrorMessage(loadError));
    } finally {
      setHistoryLoading(false);
    }
  }, [document.id, onAuthenticationExpired, token]);

  useEffect(() => {
    if (historyOpen) loadHistory();
  }, [historyOpen, loadHistory]);

  const clearRestoreRequest = useCallback((requestId) => {
    setRestoreRequest((current) => (
      current?.id === requestId ? null : current
    ));
  }, []);

  useEffect(() => {
    const yDoc = new Y.Doc();
    const awareness = new Awareness(yDoc);
    let disposed = false;
    let reconnectTimer;
    let reconnectAttempts = 0;
    let heartbeatInterval;
    let heartbeatTimeout;
    let snapshotTimer;
    let participantRefreshFrame = 0;
    let socket;
    yDocRef.current = yDoc;
    awarenessRef.current = awareness;
    socketRef.current = null;
    readyRef.current = false;
    setSyncDoc(null);
    setParticipants([]);
    setConnection("connecting");
    setSaveState(pendingContentSaveRef.current ? "paused" : "saved");
    setError("");
    const localUser = { name: username, color: colorForUser(username) };

    // Chức năng: Thực hiện `refreshParticipants` (refresh Participants) trong ứng dụng.
    const refreshParticipants = () => {
      const currentParticipants = Array.from(awareness.getStates().entries())
        .filter(([, state]) => state?.user?.name)
        .map(([clientId, state]) => ({
          clientId,
          name: state.user.name,
          color: state.user.color || colorForUser(state.user.name),
          isCurrentUser: clientId === yDoc.clientID,
        }));
      window.cancelAnimationFrame(participantRefreshFrame);
      participantRefreshFrame = window.requestAnimationFrame(() => {
        setParticipants(currentParticipants);
      });
    };
    // Chức năng: Gửi, chia sẻ hoặc xuất `sendAwareness` (send Awareness) trong ứng dụng.
    const sendAwareness = () => {
      const activeSocket = socketRef.current;
      if (
        activeSocket?.readyState === WebSocket.OPEN
        && connectionReadyRef.current
      ) {
        activeSocket.send(awarenessPayload(awareness, [yDoc.clientID]));
      }
    };
    // Chức năng: Xóa, đóng hoặc giải phóng `stopHeartbeat` (stop Heartbeat) trong ứng dụng.
    const stopHeartbeat = () => {
      window.clearInterval(heartbeatInterval);
      window.clearTimeout(heartbeatTimeout);
      heartbeatInterval = undefined;
      heartbeatTimeout = undefined;
    };
    // Chức năng: Tạo hoặc thiết lập `startHeartbeat` (start Heartbeat) trong ứng dụng.
    const startHeartbeat = (activeSocket) => {
      stopHeartbeat();
      // Chức năng: Gửi, chia sẻ hoặc xuất `sendPing` (send Ping) trong ứng dụng.
      const sendPing = () => {
        if (activeSocket.readyState !== WebSocket.OPEN) return;
        activeSocket.send("ping");
        heartbeatTimeout = window.setTimeout(() => {
          heartbeatTimeout = undefined;
          if (
            socketRef.current === activeSocket
            && activeSocket.readyState === WebSocket.OPEN
          ) {
            activeSocket.close();
          }
        }, 10000);
      };

      sendPing();
      heartbeatInterval = window.setInterval(sendPing, 15000);
    };
    // Chức năng: Thực hiện `onAwarenessUpdate` (on Awareness Update) trong ứng dụng.
    const onAwarenessUpdate = ({ added, updated, removed }, origin) => {
      refreshParticipants();
      if (origin === "remote") return;
      const clients = [...added, ...updated, ...removed];
      const activeSocket = socketRef.current;
      if (
        clients.length
        && activeSocket?.readyState === WebSocket.OPEN
        && connectionReadyRef.current
      ) {
        activeSocket.send(awarenessPayload(awareness, clients));
      }
    };
    const queueSnapshotPersistence = () => {
      window.clearTimeout(snapshotTimer);
      snapshotTimer = window.setTimeout(() => {
        const activeSocket = socketRef.current;
        if (
          activeSocket?.readyState === WebSocket.OPEN
          && connectionReadyRef.current
          && canEditRef.current
        ) {
          activeSocket.send(encodeYjsSnapshot(yDoc));
        }
      }, 300);
    };
    // Chức năng: Thực hiện `onDocumentUpdate` (on Document Update) trong ứng dụng.
    const onDocumentUpdate = (update, origin) => {
      const activeSocket = socketRef.current;
      if (
        origin !== "remote"
        && activeSocket?.readyState === WebSocket.OPEN
        && connectionReadyRef.current
        && canEditRef.current
      ) {
        activeSocket.send(update);
        queueSnapshotPersistence();
      }
    };
    // Chức năng: Tạo hoặc thiết lập `connectSocket` (connect Socket) trong ứng dụng.
    const connectSocket = () => {
      if (disposed) return;
      const activeSocket = new WebSocket(
        `${WS_URL}/ws/documents/${encodeURIComponent(document.id)}?token=${encodeURIComponent(token)}&client_id=${yDoc.clientID}`,
      );
      socket = activeSocket;
      activeSocket.binaryType = "arraybuffer";
      socketRef.current = activeSocket;
      setConnection("connecting");

      // Chức năng: Thực hiện `onOpen` (on Open) trong ứng dụng.
      const onOpen = () => {
        reconnectAttempts = 0;
        setConnection("connected");
        startHeartbeat(activeSocket);
        awareness.setLocalStateField("user", localUser);
        if (canEditRef.current && connectionReadyRef.current) {
          activeSocket.send(encodeYjsSnapshot(yDoc));
        }
        sendAwareness();
        if (connectionReadyRef.current) {
          activeSocket.send(JSON.stringify({ type: "awareness-request" }));
        }
      };
      // Chức năng: Thực hiện `onMessage` (on Message) trong ứng dụng.
      const onMessage = (event) => {
        if (event.data === "pong") {
          window.clearTimeout(heartbeatTimeout);
          heartbeatTimeout = undefined;
          return;
        }
        if (event.data instanceof ArrayBuffer) {
          try {
            Y.applyUpdate(yDoc, new Uint8Array(event.data), "remote");
            if (!readyRef.current) {
              readyRef.current = true;
              setSyncDoc({ documentId: document.id, yDoc });
              syncResetInProgressRef.current = false;
              offlineDraftCreatedRef.current = false;
              hasConnectedRef.current = true;
              setResettingSync(false);
            }
          } catch {
            setError("Không thể đồng bộ nội dung tài liệu.");
          }
          return;
        }

        try {
          const payload = JSON.parse(event.data);
          if (payload.type === "awareness") {
            applyAwarenessUpdate(awareness, Uint8Array.from(payload.update), "remote");
          } else if (payload.type === "awareness-request") {
            sendAwareness();
          } else if (payload.type === "participants") {
            const activeClientIds = new Set(
              (payload.sessions || []).map((session) => Number(session.client_id)),
            );
            const staleClientIds = Array.from(awareness.getStates().keys())
              .filter((clientId) => clientId !== yDoc.clientID && !activeClientIds.has(clientId));
            if (staleClientIds.length) {
              removeAwarenessStates(awareness, staleClientIds, "remote");
            }
          } else if (payload.type === "error") {
            setError(payload.message);
          } else if (payload.type === "permission") {
            if (payload.role === "editor" || payload.role === "viewer") {
              setAccessRole(payload.role);
              onDocumentUpdatedRef.current({
                ...documentRef.current,
                access_role: payload.role,
              });
            }
          }
        } catch {
          setError("Không thể đồng bộ con trỏ cộng tác.");
        }
      };
      // Chức năng: Thực hiện `onError` (on Error) trong ứng dụng.
      const onError = () => activeSocket.close();
      // Chức năng: Thực hiện `onClose` (on Close) trong ứng dụng.
      const onClose = () => {
        stopHeartbeat();
        activeSocket.removeEventListener("open", onOpen);
        activeSocket.removeEventListener("message", onMessage);
        activeSocket.removeEventListener("error", onError);
        activeSocket.removeEventListener("close", onClose);
        if (socketRef.current === activeSocket) socketRef.current = null;
        setConnection("disconnected");
        awareness.setLocalState(null);
        if (disposed) return;
        reconnectAttempts += 1;
        const delay = Math.min(1000 * (2 ** Math.min(reconnectAttempts - 1, 4)), 15000);
        reconnectTimer = window.setTimeout(connectSocket, delay);
      };
      activeSocket.addEventListener("open", onOpen);
      activeSocket.addEventListener("message", onMessage);
      activeSocket.addEventListener("error", onError);
      activeSocket.addEventListener("close", onClose);
    };

    awareness.on("update", onAwarenessUpdate);
    refreshParticipants();
    connectSocket();
    const keepAwarenessAlive = window.setInterval(sendAwareness, 15000);
    yDoc.on("update", onDocumentUpdate);

    return () => {
      disposed = true;
      window.clearTimeout(reconnectTimer);
      window.clearTimeout(snapshotTimer);
      window.clearTimeout(saveTimerRef.current);
      window.clearInterval(keepAwarenessAlive);
      stopHeartbeat();
      yDoc.off("update", onDocumentUpdate);
      awareness.off("update", onAwarenessUpdate);
      socket?.close();
      awareness.destroy();
      yDoc.destroy();
      yDocRef.current = null;
      awarenessRef.current = null;
      socketRef.current = null;
      readyRef.current = false;
      window.cancelAnimationFrame(participantRefreshFrame);
    };
  }, [document.id, syncGeneration, token, username]);

  useEffect(() => {
    if (!connectionReady) {
      if (
        (hasConnectedRef.current || pendingContentSaveRef.current)
        && !syncResetInProgressRef.current
      ) {
        reconnectPendingRef.current = true;
      }
      return;
    }

    if (
      reconnectPendingRef.current
      || (
        offlineDraftCreatedRef.current
        && !syncResetInProgressRef.current
      )
      || (pendingContentSaveRef.current && !hasConnectedRef.current)
    ) {
      reconnectPendingRef.current = false;
      syncResetInProgressRef.current = true;
      setResettingSync(true);
      setConnection("connecting");
      setSyncDoc(null);
      setRestoreRequest(null);
      offlineDraftToSyncRef.current = null;
      setSyncGeneration((generation) => generation + 1);
      return;
    }

    if (!syncResetInProgressRef.current) hasConnectedRef.current = true;
  }, [connectionReady]);

  useEffect(() => {
    if (
      !connectionUsable
      || !canEdit
      || syncDoc?.documentId !== document.id
      || offlineDraft === null
      || offlineDraftToSyncRef.current === offlineDraft
    ) {
      return;
    }

    offlineDraftToSyncRef.current = offlineDraft;
    restoreSequenceRef.current += 1;
    setRestoreRequest({
      id: restoreSequenceRef.current,
      documentId: document.id,
      content: offlineDraft,
    });
  }, [canEdit, connectionUsable, document.id, offlineDraft, syncDoc]);

  useEffect(() => {
    if (!connectionUsable || !canEdit || syncDoc?.documentId !== document.id) return;
    const activeSocket = socketRef.current;
    const yDoc = yDocRef.current;
    if (activeSocket?.readyState === WebSocket.OPEN && yDoc) {
      activeSocket.send(encodeYjsSnapshot(yDoc));
      const awareness = awarenessRef.current;
      if (awareness) {
        activeSocket.send(awarenessPayload(awareness, [yDoc.clientID]));
      }
      activeSocket.send(JSON.stringify({ type: "awareness-request" }));
    }
  }, [canEdit, connectionUsable, document.id, syncDoc]);

  // Chức năng: Gửi, chia sẻ hoặc xuất `shareDocument` (share Document) trong ứng dụng.
  async function shareDocument(event) {
    event.preventDefault();
    setPermissionBusy(true);
    setPermissionMessage("");
    try {
      const response = await fetch(`${API_URL}/api/documents/${document.id}/share`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ username: shareUsername.trim(), role: shareRole }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.detail || "Không thể chia sẻ tài liệu.");
      }

      const usersResponse = await fetch(`${API_URL}/api/documents/${document.id}/shares`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!usersResponse.ok) {
        throw new Error("Đã chia sẻ nhưng không thể tải lại danh sách.");
      }
      setSharedUsers(await usersResponse.json());
      notifyPermissionChange(shareUsername.trim());
      setPermissionMessage(`Đã chia sẻ tài liệu với ${shareUsername.trim()}.`);
      setShareUsername("");
    } catch (permissionError) {
      setPermissionMessage(permissionError.message);
    } finally {
      setPermissionBusy(false);
    }
  }

  // Chức năng: Gửi, chia sẻ hoặc xuất `notifyPermissionChange` (notify Permission Change) trong ứng dụng.
  function notifyPermissionChange(username) {
    const activeSocket = socketRef.current;
    if (activeSocket?.readyState === WebSocket.OPEN) {
      activeSocket.send(JSON.stringify({
        type: "permissions-changed",
        username,
      }));
    }
  }

  // Chức năng: Cập nhật hoặc áp dụng `updateSharedRole` (update Shared Role) trong ứng dụng.
  async function updateSharedRole(username, role) {
    setPermissionBusy(true);
    setPermissionMessage("");
    try {
      const response = await fetch(
        `${API_URL}/api/documents/${document.id}/shares/${encodeURIComponent(username)}`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ role }),
        },
      );
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.detail || "Không thể cập nhật quyền.");
      }
      setSharedUsers((users) => users.map((user) => (
        user.username === username ? { ...user, role } : user
      )));
      notifyPermissionChange(username);
      setPermissionMessage(`Đã cập nhật quyền của ${username}.`);
    } catch (permissionError) {
      setPermissionMessage(permissionError.message);
    } finally {
      setPermissionBusy(false);
    }
  }

  // Chức năng: Xóa, đóng hoặc giải phóng `revokeSharedUser` (revoke Shared User) trong ứng dụng.
  async function revokeSharedUser(username) {
    if (!window.confirm(`Thu hồi quyền truy cập của ${username}?`)) return;

    setPermissionBusy(true);
    setPermissionMessage("");
    try {
      const response = await fetch(
        `${API_URL}/api/documents/${document.id}/shares/${encodeURIComponent(username)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.detail || "Không thể thu hồi quyền truy cập.");
      }

      setSharedUsers((users) => users.filter((user) => user.username !== username));
      notifyPermissionChange(username);
      setPermissionMessage(`Đã thu hồi quyền truy cập của ${username}.`);
    } catch (permissionError) {
      setPermissionMessage(permissionError.message);
    } finally {
      setPermissionBusy(false);
    }
  }

  // Chức năng: Lưu hoặc ghi `saveTitle` (save Title) trong ứng dụng.
  async function saveTitle(event) {
    event.preventDefault();
    if (!connectionUsable) {
      setTitleError("Không thể đổi tên khi mất kết nối máy chủ.");
      return;
    }
    const title = titleDraft.trim();
    if (!title) {
      setTitleError("Tên tài liệu không được để trống.");
      return;
    }
    if (title === document.title) {
      setEditingTitle(false);
      return;
    }

    setSavingTitle(true);
    setTitleError("");
    try {
      const response = await fetch(`${API_URL}/api/documents/${document.id}`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.detail || `Không thể đổi tên (${response.status})`);
      }
      onDocumentUpdated(await response.json());
      setEditingTitle(false);
    } catch (renameError) {
      setTitleError(renameError.message);
    } finally {
      setSavingTitle(false);
    }
  }

  // Chức năng: Tạo hoặc thiết lập `createVersion` (create Version) trong ứng dụng.
  async function createVersion() {
    if (!connectionUsable || !canEdit || offlineDraft !== null) return;
    setHistoryBusy(true);
    setHistoryError("");
    setHistoryMessage("");
    try {
      const version = await request(
        `/api/documents/${document.id}/versions`,
        token,
        {
          method: "POST",
          body: JSON.stringify({
            content_snapshot: latestContentRef.current || "",
          }),
        },
      );
      setHistoryVersions((versions) => [version, ...versions]);
      setSelectedVersionId(version.id);
      setHistoryMessage("Đã lưu phiên bản hiện tại.");
    } catch (saveError) {
      if (saveError?.status === 401) onAuthenticationExpired();
      setHistoryError(getErrorMessage(saveError));
    } finally {
      setHistoryBusy(false);
    }
  }

  // Chức năng: Xử lý `restoreVersion` (restore Version) trong ứng dụng.
  async function restoreVersion(version) {
    if (!canEdit || !connectionUsable || offlineDraft !== null || !version) return;
    if (!window.confirm("Khôi phục phiên bản này? Nội dung hiện tại sẽ được lưu thành một phiên bản mới.")) {
      return;
    }

    setHistoryBusy(true);
    setHistoryError("");
    setHistoryMessage("");
    try {
      const restored = await request(
        `/api/documents/${document.id}/restore/${version.id}`,
        token,
        { method: "POST" },
      );
      latestContentRef.current = restored.content || "";
      onDocumentUpdated(restored);
      restoreSequenceRef.current += 1;
      setRestoreRequest({
        id: restoreSequenceRef.current,
        documentId: document.id,
        content: restored.content || "",
      });
      await loadHistory();
      setHistoryMessage("Đã khôi phục phiên bản. Nội dung đang được đồng bộ.");
    } catch (restoreError) {
      if (restoreError?.status === 401) onAuthenticationExpired();
      setHistoryError(getErrorMessage(restoreError));
    } finally {
      setHistoryBusy(false);
    }
  }

  const selectedVersion = historyVersions.find(
    (version) => version.id === selectedVersionId,
  );
  const selectedVersionPreview = selectedVersion
    ? documentPreview(selectedVersion.content_snapshot).trim()
    : "";

  // Chức năng: Gửi, chia sẻ hoặc xuất `exportPdf` (export Pdf) trong ứng dụng.
  async function exportPdf() {
    if (!connectionUsable) {
      setPdfError("Không thể xuất PDF khi mất kết nối máy chủ.");
      return;
    }
    const paper = window.document.querySelector(".editor-workspace .paper");
    if (!paper) {
      setPdfError("Không tìm thấy nội dung tài liệu để xuất.");
      return;
    }
    if (paper.querySelector(".image-loading")) {
      setPdfError("Vui lòng đợi ảnh tải xong rồi thử xuất PDF.");
      return;
    }

    setPdfError("");
    setPdfExporting(true);
    const exportHost = window.document.createElement("div");
    exportHost.className = "editor-workspace pdf-export-host";
    exportHost.dataset.pdfExportHost = "true";
    const exportPaper = paper.cloneNode(true);
    exportPaper.style.height = "auto";
    exportPaper.style.minHeight = "0";
    exportPaper.style.margin = "0";
    exportPaper.style.background = "#fff";
    exportPaper.style.backgroundImage = "none";
    exportPaper.style.border = "0";
    exportPaper.style.borderRadius = "0";
    exportPaper.style.boxShadow = "none";
    exportPaper.style.width = "210mm";
    exportPaper.querySelectorAll(".page-container").forEach((pageContainer) => {
      pageContainer.style.width = "210mm";
      pageContainer.style.height = "297mm";
      pageContainer.style.minHeight = "297mm";
      pageContainer.style.margin = "0";
      pageContainer.style.padding = "25.4mm";
      pageContainer.style.border = "0";
      pageContainer.style.borderRadius = "0";
      pageContainer.style.boxShadow = "none";
      pageContainer.style.overflow = "hidden";
    });
    exportPaper.querySelectorAll(".remove-image-button, .image-resize-handle").forEach((button) => {
      button.remove();
    });
    exportPaper.querySelectorAll(".document-image-block.selected").forEach((image) => {
      image.classList.remove("selected");
    });
    exportPaper.querySelectorAll(".collaboration-cursor__caret").forEach((caret) => caret.remove());
    exportPaper.querySelectorAll(".collaboration-cursor__selection").forEach((selection) => {
      selection.replaceWith(...selection.childNodes);
    });
    if (exportPaper.querySelector(".legacy-read-only-content")) {
      exportPaper.querySelector(".ProseMirror")?.remove();
    }
    exportHost.append(exportPaper);
    window.document.body.append(exportHost);

    const safeTitle = (document.title || "document")
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
      .trim()
      .replace(/[. ]+$/g, "") || "document";

    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
        import("html2canvas"),
        import("jspdf"),
      ]);
      const pageContainers = Array.from(exportPaper.querySelectorAll(".page-container"));
      if (!pageContainers.length) pageContainers.push(exportPaper);
      const pdf = new jsPDF({
        format: "a4",
        orientation: "portrait",
        unit: "mm",
        compress: true,
      });

      for (const [index, pageContainer] of pageContainers.entries()) {
        const canvas = await html2canvas(pageContainer, {
          backgroundColor: "#fff",
          onclone: (clonedDocument) => {
            const clonedHost = clonedDocument.querySelector("[data-pdf-export-host]");
            if (clonedHost) clonedHost.style.visibility = "visible";
          },
          scale: 2,
          useCORS: true,
        });
        if (index > 0) pdf.addPage("a4", "portrait");
        pdf.addImage(
          canvas.toDataURL("image/jpeg", 0.98),
          "JPEG",
          0,
          0,
          210,
          297,
          undefined,
          "FAST",
        );
      }

      pdf.save(`${safeTitle}.pdf`);
    } catch (exportError) {
      setPdfError(
        exportError instanceof Error
          ? `Không thể tạo PDF: ${exportError.message}`
          : "Không thể tạo PDF. Vui lòng thử lại.",
      );
    } finally {
      exportHost.remove();
      setPdfExporting(false);
    }
  }

  return (
    <section className="editor-panel">
      <header className="document-header">
        <div className="document-heading">
          <span className="file-icon" aria-hidden="true">▤</span>
          {editingTitle ? (
            <form className="document-title-form" onSubmit={saveTitle}>
              <input
                aria-label="Tên tài liệu"
                autoFocus
                disabled={!connectionUsable || savingTitle}
                onChange={(event) => setTitleDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setTitleDraft(document.title);
                    setEditingTitle(false);
                  }
                }}
                value={titleDraft}
              />
              <button aria-label="Lưu tên tài liệu" disabled={!connectionUsable || savingTitle} type="submit">✓</button>
            </form>
          ) : (
            <>
              <h1>{document.title}</h1>
              {canEditOnline && (
                <button
                  aria-label="Đổi tên tài liệu"
                  className="document-title-edit"
                  onClick={() => {
                    setTitleDraft(document.title);
                    setTitleError("");
                    setEditingTitle(true);
                  }}
                  title="Đổi tên tài liệu"
                  type="button"
                >
                  ✎
                </button>
              )}
            </>
          )}
        </div>
        <div className="document-header-actions">
          <button
            className="pdf-export-button"
            disabled={!syncDoc || !connectionUsable || offlineDraft !== null || pdfExporting}
            onClick={exportPdf}
            title="Tải tài liệu xuống dưới dạng PDF"
            type="button"
          >
            {pdfExporting ? "Đang tạo PDF…" : "Xuất PDF"}
          </button>
          <button
            aria-expanded={historyOpen}
            className="history-toggle"
            onClick={() => {
              setHistoryOpen((open) => !open);
              setPermissionsOpen(false);
              setHistoryMessage("");
            }}
            type="button"
          >
            Lịch sử
          </button>
          {isOwner && (
            <button
              aria-expanded={permissionsOpen}
              className="permission-toggle"
              onClick={() => {
                setPermissionsOpen((open) => !open);
                setHistoryOpen(false);
                setPermissionMessage("");
              }}
              type="button"
            >
              Quyền truy cập
            </button>
          )}
          <div
            aria-label={`${participants.length} người tham gia tài liệu`}
            className="active-participants"
          >
            <span className="participant-count">{participants.length} người tham gia</span>
            <div className="participant-avatars">
              {participants.map((participant) => (
                <span
                  aria-label={`${participant.name}${participant.isCurrentUser ? " (bạn)" : ""}`}
                  className="participant-avatar"
                  key={participant.clientId}
                  style={{ backgroundColor: participant.color }}
                  title={`${participant.name}${participant.isCurrentUser ? " (bạn)" : ""}`}
                >
                  {participant.name.slice(0, 1).toUpperCase()}
                </span>
              ))}
            </div>
          </div>
          <span className={`connection-dot ${connectionUsable ? "connected" : resettingSync || apiConnected === null || (connection === "connecting" && !hasConnectedRef.current) ? "connecting" : "disconnected"}`} />
          <span>{connectionUsable ? "Đã kết nối" : resettingSync || apiConnected === null || (connection === "connecting" && !hasConnectedRef.current) ? "Đang kết nối" : "Mất kết nối"}</span>
          <span className="status-divider">·</span>
          <span>{saveState === "saving" ? "Đang lưu…" : saveState === "error" ? "Lỗi lưu" : saveState === "paused" ? "Bản nháp local" : "Đã lưu"}</span>
          {!canEdit ? (
            <span className="read-only-badge">Chỉ xem</span>
          ) : offlineMode ? (
            <span className="read-only-badge">Đang sửa bản nháp offline</span>
          ) : resettingSync ? (
            <span className="read-only-badge">Đang đồng bộ trạng thái chung</span>
          ) : null}
        </div>
      </header>

      {offlineDraft !== null && (
        <section className="offline-draft-banner" aria-label="Bản nháp local chưa đồng bộ">
          <div>
            <strong>Bản nháp local chưa đồng bộ</strong>
            <p>
              {connectionUsable
                ? "Đang tự đồng bộ bản nháp lên server và các client khác."
                : "Các chỉnh sửa được giữ trên thiết bị này và sẽ tự đồng bộ khi kết nối trở lại."}
            </p>
          </div>
        </section>
      )}

      {titleError && <p className="editor-error title-error" role="alert">{titleError}</p>}
      {pdfError && <p className="editor-error pdf-error" role="alert">{pdfError}</p>}
      {historyOpen && (
        <div
          className="permissions-backdrop history-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setHistoryOpen(false);
          }}
        >
          <section
            aria-labelledby="history-panel-title"
            aria-modal="true"
            className="history-panel"
            role="dialog"
          >
            <button
              aria-label="Đóng lịch sử phiên bản"
              className="permissions-close"
              onClick={() => setHistoryOpen(false)}
              type="button"
            >
              ×
            </button>
            <header className="history-panel-header">
              <div>
                <h2 id="history-panel-title">Lịch sử phiên bản</h2>
                <p>Xem lại hoặc khôi phục nội dung đã lưu.</p>
              </div>
              {canEditOnline && offlineDraft === null && (
                <button
                  className="small-primary-button"
                  disabled={historyBusy || !connectionUsable}
                  onClick={createVersion}
                  type="button"
                >
                  {historyBusy ? "Đang lưu…" : "Lưu phiên bản hiện tại"}
                </button>
              )}
            </header>
            {historyError && <p className="history-error" role="alert">{historyError}</p>}
            <div className="history-content">
              <div className="history-version-list" aria-label="Các phiên bản đã lưu">
                {historyLoading ? (
                  <p className="history-empty">Đang tải lịch sử…</p>
                ) : historyVersions.length ? (
                  historyVersions.map((version, index) => (
                    <button
                      aria-pressed={version.id === selectedVersionId}
                      className={`history-version ${version.id === selectedVersionId ? "selected" : ""}`}
                      key={version.id}
                      onClick={() => setSelectedVersionId(version.id)}
                      type="button"
                    >
                      <strong>{index === 0 ? "Phiên bản mới nhất" : `Phiên bản ${historyVersions.length - index}`}</strong>
                      <time dateTime={version.created_at}>{versionDate(version.created_at)}</time>
                    </button>
                  ))
                ) : (
                  <p className="history-empty">Chưa có phiên bản nào được lưu.</p>
                )}
              </div>
              <div className="history-preview">
                {selectedVersion ? (
                  <>
                    <div className="history-preview-heading">
                      <div>
                        <h3>{versionDate(selectedVersion.created_at)}</h3>
                        <p>Nội dung bản lưu</p>
                      </div>
                      {canEditOnline && offlineDraft === null && (
                        <button
                          className="small-primary-button"
                          disabled={historyBusy || !connectionUsable}
                          onClick={() => restoreVersion(selectedVersion)}
                          type="button"
                        >
                          Khôi phục phiên bản
                        </button>
                      )}
                    </div>
                    <div className="history-preview-content">
                      {selectedVersionPreview || "Phiên bản này không có nội dung."}
                    </div>
                  </>
                ) : (
                  <p className="history-empty">
                    Chọn một phiên bản để xem nội dung.
                  </p>
                )}
              </div>
            </div>
            {historyMessage && <p className="history-message" role="status">{historyMessage}</p>}
          </section>
        </div>
      )}
      {permissionsOpen && isOwner && (
        <div
          className="permissions-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPermissionsOpen(false);
          }}
        >
        <section
          aria-label="Quyền truy cập tài liệu"
          className="permissions-panel"
          role="dialog"
        >
          <button
            aria-label="Đóng quyền truy cập"
            className="permissions-close"
            onClick={() => setPermissionsOpen(false)}
            type="button"
          >
            ×
          </button>
          <form className="permission-section share-form" onSubmit={shareDocument}>
            <div>
              <h2>Chia sẻ với người dùng</h2>
              <p>Nhập tên đăng nhập và cấp quyền xem hoặc chỉnh sửa.</p>
            </div>
            <label className="permission-control">
              <span>Tên đăng nhập</span>
              <input onChange={(event) => setShareUsername(event.target.value)} required value={shareUsername} />
            </label>
            <label className="permission-control">
              <span>Quyền</span>
              <select onChange={(event) => setShareRole(event.target.value)} value={shareRole}>
                <option value="viewer">Chỉ xem</option>
                <option value="editor">Được chỉnh sửa</option>
              </select>
            </label>
            <button className="small-primary-button" disabled={permissionBusy} type="submit">Chia sẻ</button>
          </form>
          <div className="shared-users">
            <h2>Người được phép truy cập</h2>
            {loadingShares ? <p>Đang tải danh sách…</p> : sharedUsers.length ? (
              <ul>
                {sharedUsers.map((user) => (
                  <li key={user.username}>
                    <span className="shared-user-avatar">{user.username.slice(0, 1).toUpperCase()}</span>
                    <span className="shared-user-name">{user.username}</span>
                    <select
                      aria-label={`Quyền của ${user.username}`}
                      className="shared-user-role-select"
                      disabled={permissionBusy}
                      onChange={(event) => updateSharedRole(user.username, event.target.value)}
                      value={user.role}
                    >
                      <option value="viewer">Chỉ xem</option>
                      <option value="editor">Được chỉnh sửa</option>
                    </select>
                    <button
                      aria-label={`Thu hồi quyền truy cập của ${user.username}`}
                      className="shared-user-revoke"
                      disabled={permissionBusy}
                      onClick={() => revokeSharedUser(user.username)}
                      type="button"
                    >
                      Thu hồi
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p>Chưa chia sẻ với người dùng nào.</p>}
          </div>
          {permissionMessage && <p className="permission-message" role="status">{permissionMessage}</p>}
        </section>
        </div>
      )}
      {error && <p className="editor-error" role="alert">{error}</p>}
      {syncDoc?.documentId === document.id ? (
        <CollaborativeCanvas
          awareness={awarenessRef.current}
          canEdit={canEditLocally}
          canUploadImage={connectionUsable}
          document={document}
          formatting={formatting}
          onFormattingChange={onFormattingChange}
          onSaveState={saveContent}
          onAuthenticationExpired={onAuthenticationExpired}
          restoreRequest={restoreRequest}
          onRestoreApplied={clearRestoreRequest}
          token={token}
          username={username}
          yDoc={syncDoc.yDoc}
          key={document.id}
        />
      ) : (
        <div className="editor-loading">Đang mở tài liệu…</div>
      )}
    </section>
  );
}
