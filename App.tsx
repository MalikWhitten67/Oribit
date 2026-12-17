import { read } from "fs-extra";
import * as Vader from "vaderjs-native";

/* ================================================================== */
/* Types                                                              */
/* ================================================================== */
type Priority = "low" | "normal" | "high";
type Theme = "dark" | "light";

type Task = {
  id: string;
  title: string;
  done: boolean;
  createdAt: number;
  dueDate?: number;
  priority: Priority;
  tags: string[];
  project?: string;
};

type DeviceInfo = {
  platform: string;
  version: string;
  architecture: string;
  appId: string;
  battery: string;
  network: string;
  storage: string;
  appVersion: string;
};

type Settings = {
  theme: Theme;
  haptics: boolean;
  notifications: boolean;
};

type DailyStat = { date: string; completed: number };
type Stats = { daily: DailyStat[]; totalCompleted: number };

declare global {
  interface Window {
    nativeCall?: (
      command: string,
      args?: Record<string, any>
    ) => Promise<any>;
  }
}

/* ================================================================== */
/* Constants                                                          */
/* ================================================================== */
const FILES = {
  tasks: "orbit-tasks.json",
  stats: "orbit-stats.json",
  settings: "orbit-settings.json"
};

const DARK = {
  background: "#080b12",
  panel: "#111827",
  panelLight: "#182235",
  border: "#263247",
  text: "#f1f5f9",
  muted: "#8996aa",
  accent: "#8b7cff",
  accentSoft: "rgba(139,124,255,0.14)",
  green: "#4ade80",
  amber: "#fbbf24",
  red: "#fb7185"
};

const LIGHT = {
  background: "#f6f7fb",
  panel: "#ffffff",
  panelLight: "#eef1f7",
  border: "#d9dfea",
  text: "#0f172a",
  muted: "#5b6779",
  accent: "#6d5dfc",
  accentSoft: "rgba(109,93,252,0.12)",
  green: "#16a34a",
  amber: "#d97706",
  red: "#e11d48"
};

const priorityColor = (p: Priority, c: typeof DARK) =>
  p === "high" ? c.red : p === "low" ? c.muted : c.accent;

/* ================================================================== */
/* Global CSS                                                         */
/* ================================================================== */
function globalCss(c: typeof DARK) {
  return `
  :root {
    --safe-top: 0px;
    --safe-bottom: env(safe-area-inset-bottom, 0px);
  }
  html, body, #app {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: ${c.background};
    overflow: hidden;
    -webkit-text-size-adjust: 100%;
    overscroll-behavior: none;
  }
  * { -webkit-tap-highlight-color: transparent; box-sizing: border-box; }
  button { font-family: inherit; }
  input, select { font-family: inherit; }
  ::-webkit-scrollbar { width: 0; height: 0; }
`;
}

function injectGlobalCSS(c: typeof DARK) {
  if (typeof document === "undefined") return;
  let el = document.getElementById("orbit-global-css") as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = "orbit-global-css";
    document.head.appendChild(el);
  }
  el.textContent = globalCss(c);
}

/* ================================================================== */
/* Bridge helpers                                                     */
/* ================================================================== */
async function nativeRequest(
  command: string,
  args: Record<string, any> = {}
) {
  if (!window.nativeCall) throw new Error("Native bridge unavailable");
  const result = await window.nativeCall(command, args);
  if (!result?.ok) throw new Error(result?.error?.message || `${command} failed`);
  return result.data;
}

function waitForBridge(timeoutMs = 1500): Promise<boolean> {
  return new Promise(resolve => {
    if (window.nativeCall) return resolve(true);
    const start = Date.now();
    const tick = () => {
      if (window.nativeCall) return resolve(true);
      if (Date.now() - start > timeoutMs) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
}

async function haptic(kind: "light" | "medium" | "success" | "error") {
  try {
    if (window.nativeCall) await nativeRequest(`haptics.${kind}`);
  } catch {
    /* ignore */
  }
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    let content: string | null = null;
    try {
      content = await Vader.FS.readFile(file)
    } catch {
      content = null;
    }
    if (!content) content = localStorage.getItem(file);
    if (!content) return null;
    return JSON.parse(content) as T;
  } catch {
    return null;
  }
}

async function writeJson(file: string, data: any): Promise<void> {
  const content = JSON.stringify(data);
  if (window.nativeCall) {
    await nativeRequest("fs.writeFile", { path: file, content });
  } else {
    localStorage.setItem(file, content);
  }
}

/* ================================================================== */
/* Date helpers                                                       */
/* ================================================================== */
const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;

function startOfDay(ts: number) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function formatDue(ts?: number) {
  if (!ts) return "";
  const today = startOfDay(Date.now());
  const due = startOfDay(ts);
  const diff = Math.round((due - today) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff < 0) return `${Math.abs(diff)}d overdue`;
  if (diff < 7) return `In ${diff}d`;
  return new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric"
  });
}

function dueTone(ts: number | undefined, c: typeof DARK) {
  if (!ts) return c.muted;
  const today = startOfDay(Date.now());
  const due = startOfDay(ts);
  if (due < today) return c.red;
  if (due === today) return c.amber;
  return c.muted;
}

/* ================================================================== */
/* App                                                                */
/* ================================================================== */
function App() {
  /* ---------------- state ---------------- */
  const [tasks, setTasks] = Vader.useState<Task[]>([]);
  const [stats, setStats] = Vader.useState<Stats>({
    daily: [],
    totalCompleted: 0
  });
  const [settings, setSettings] = Vader.useState<Settings>({
    theme: "dark",
    haptics: true,
    notifications: true
  });

  const [draft, setDraft] = Vader.useState("");
  const [draftDue, setDraftDue] = Vader.useState("");
  const [draftPriority, setDraftPriority] = Vader.useState<Priority>("normal");
  const [draftTag, setDraftTag] = Vader.useState("");

  const [tab, setTab] = Vader.useState("overview");
  const [filter, setFilter] = Vader.useState<"all" | "active" | "done">("all");
  const [query, setQuery] = Vader.useState("");
  const [sortBy, setSortBy] = Vader.useState<"created" | "due" | "priority">(
    "created"
  );

  const [editingId, setEditingId] = Vader.useState<string | null>(null);
  const [editText, setEditText] = Vader.useState("");

  const [lastDeleted, setLastDeleted] = Vader.useState<Task | null>(null);
  const [undoTimer, setUndoTimer] = Vader.useState<any>(null);

  const [device, setDevice] = Vader.useState<DeviceInfo>({
    platform: "Detecting…",
    version: "…",
    architecture: "…",
    appId: "…",
    battery: "…",
    network: "…",
    storage: "…",
    appVersion: "…"
  });

  const [bridgeReady, setBridgeReady] = Vader.useState(false);
  const [loading, setLoading] = Vader.useState(true);
  const [saving, setSaving] = Vader.useState(false);
  const [message, setMessage] = Vader.useState("");

  /* focus timer */
  const [focusTaskId, setFocusTaskId] = Vader.useState<string | null>(null);
  const [focusSeconds, setFocusSeconds] = Vader.useState(25 * 60);
  const [focusRunning, setFocusRunning] = Vader.useState(false);

  const colors = settings.theme === "dark" ? DARK : LIGHT;

  /* ---------------- derived ---------------- */
  const completed = tasks.filter(t => t.done).length;
  const remaining = tasks.length - completed;

  const todayStart = startOfDay(Date.now());
  const dueToday = tasks.filter(
    t => !t.done && t.dueDate && startOfDay(t.dueDate) <= todayStart
  ).length;

  const filtered = tasks
    .filter(t => {
      if (filter === "active" && t.done) return false;
      if (filter === "done" && !t.done) return false;
      if (query.trim()) {
        const q = query.toLowerCase();
        const hay = `${t.title} ${t.tags.join(" ")} ${t.project || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === "due") {
        const ad = a.dueDate ?? Number.MAX_SAFE_INTEGER;
        const bd = b.dueDate ?? Number.MAX_SAFE_INTEGER;
        return ad - bd;
      }
      if (sortBy === "priority") {
        const rank = { high: 0, normal: 1, low: 2 };
        return rank[a.priority] - rank[b.priority];
      }
      return b.createdAt - a.createdAt;
    });

  /* ---------------- styles (theme-aware) ---------------- */
  const styles: Record<string, any> = {
    app: {
      position: "fixed",
      top: 0, left: 0, right: 0, bottom: 0,
      width: "100vw",
      maxWidth: "100%",
      height: "100dvh",
      maxHeight: "100dvh",
      background: colors.background,
      color: colors.text,
      fontFamily:
        "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
      boxSizing: "border-box",
      overflow: "hidden",
      display: "flex",
      flexDirection: "column"
    },
    shell: {
      width: "100%",
      maxWidth: "760px",
      margin: "0 auto",
      flex: 1,
      minHeight: 0,
      display: "flex",
      flexDirection: "column",
      paddingLeft: "16px",
      paddingRight: "16px",
      paddingBottom: "calc(var(--safe-bottom, 0px) + 4px)",
      boxSizing: "border-box",
      overflow: "hidden"
    },
    header: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "flex-start",
      flexWrap: "wrap",
      gap: "10px",
      paddingTop: "calc(var(--safe-top, 0px) + 14px)",
      paddingBottom: "14px",
      flexShrink: 0
    },
    brandRow: { display: "flex", alignItems: "center", gap: "10px" },
    brandIcon: {
      width: "32px", height: "32px", borderRadius: "10px",
      display: "grid", placeItems: "center",
      background: colors.accentSoft, color: colors.accent,
      fontSize: "17px", fontWeight: 900
    },
    brand: {
      fontSize: "20px", fontWeight: 900,
      letterSpacing: "-0.5px", lineHeight: 1.1
    },
    statusPill: {
      display: "inline-flex", alignItems: "center", gap: "6px",
      fontSize: "11px", fontWeight: 600,
      padding: "5px 9px", borderRadius: "999px",
      background: colors.panelLight,
      border: `1px solid ${colors.border}`
    },
    nav: {
      display: "flex", gap: "4px", marginBottom: "14px",
      background: colors.panel,
      border: `1px solid ${colors.border}`,
      borderRadius: "12px", padding: "5px", flexShrink: 0,
      overflowX: "auto"
    },
    navButton: {
      flex: "1 0 auto", border: "none", borderRadius: "9px",
      padding: "9px 8px", fontSize: "12px", fontWeight: 700,
      cursor: "pointer", transition: "background 0.2s, color 0.2s",
      background: "transparent", color: colors.muted,
      whiteSpace: "nowrap"
    },
    navButtonActive: { background: colors.accent, color: "#fff" },
    content: {
      flex: 1, minHeight: 0,
      overflowY: "auto", overflowX: "hidden",
      WebkitOverflowScrolling: "touch",
      paddingTop: "0px", paddingBottom: "32px"
    },
    card: {
      background: colors.panel,
      border: `1px solid ${colors.border}`,
      borderRadius: "16px", padding: "14px",
      boxSizing: "border-box"
    },
    muted: { color: colors.muted, fontSize: "12px", lineHeight: 1.5 },
    h1: {
      fontSize: "22px", fontWeight: 900,
      letterSpacing: "-0.5px", margin: "0 0 4px"
    },
    button: {
      background: colors.accent, color: "#fff", border: "none",
      borderRadius: "10px", padding: "11px 14px",
      fontWeight: 700, fontSize: "13px", cursor: "pointer",
      transition: "opacity 0.15s", whiteSpace: "nowrap"
    },
    ghostButton: {
      background: colors.panelLight, color: colors.text,
      border: `1px solid ${colors.border}`,
      borderRadius: "10px", padding: "11px 14px",
      fontWeight: 700, fontSize: "13px", cursor: "pointer"
    },
    input: {
      width: "100%", minWidth: 0, boxSizing: "border-box",
      background: colors.background, color: colors.text,
      border: `1px solid ${colors.border}`,
      borderRadius: "10px", padding: "11px 13px",
      outline: "none", fontSize: "13px"
    },
    select: {
      background: colors.background, color: colors.text,
      border: `1px solid ${colors.border}`,
      borderRadius: "10px", padding: "11px 10px",
      outline: "none", fontSize: "12px"
    },
    footer: {
      flexShrink: 0, padding: "10px 0",
      borderTop: `1px solid ${colors.border}`,
      display: "flex", justifyContent: "space-between",
      flexWrap: "wrap", gap: "6px",
      color: colors.muted, fontSize: "10px", letterSpacing: "0.02em"
    },
    chip: {
      display: "inline-flex", alignItems: "center",
      padding: "3px 8px", borderRadius: "999px",
      fontSize: "10px", fontWeight: 700,
      background: colors.panelLight, color: colors.muted,
      border: `1px solid ${colors.border}`
    }
  };

  /* ---------------- load / save ---------------- */
  const loadAll = async () => {
    const [t, s, st] = await Promise.all([
      readJson<any[]>(FILES.tasks),
      readJson<Stats>(FILES.stats),
      readJson<Settings>(FILES.settings)
    ]);

    if (Array.isArray(t)) {
      setTasks(
        t.map((x: any) => ({
          ...x,
          priority: (x.priority as Priority) || "normal",
          tags: Array.isArray(x.tags) ? x.tags : []
        }))
      );
    }
    if (s && Array.isArray(s.daily)) setStats(s);
    if (st) setSettings(prev => ({ ...prev, ...st }));
    setLoading(false);
  };

  const loadDevice = async () => {
    const info: DeviceInfo = {
      platform: "Unknown",
      version: "Unavailable",
      architecture: "Unavailable",
      appId: "Unavailable",
      battery: "Unavailable",
      network: "Unavailable",
      storage: "Unavailable",
      appVersion: "Unavailable"
    };

    try {
      info.platform = String(Vader.platform());
    } catch {
      info.platform = "Unknown";
    }

    if (window.nativeCall) {
      const commands: [string, keyof DeviceInfo][] = [
        ["system.version", "version"],
        ["system.arch", "architecture"],
        ["system.appId", "appId"],
        ["battery.getInfo", "battery"], 
        ["network.type", "network"],
        ["system.storage", "storage"],
        ["system.appVersion", "appVersion"]
      ];

      for (const [command, key] of commands) {
        console.log(commands)
        try {
          const value = await nativeRequest(command);
          console.log(value)
          if (typeof value === "object" && value !== null) {
            info[key] = JSON.stringify(value);
          } else {
            info[key] = String(value);
          }
        } catch {
          info[key] = "Unavailable";
        }
      }
    }

    setDevice(info);
  };

  const saveTasks = async (next: Task[]) => {
    setTasks(next);
    setSaving(true);
    setMessage("");
    try {
      await writeJson(FILES.tasks, next);
      setMessage("Changes saved");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save changes"
      );
    } finally {
      setSaving(false);
    }
  };

  const saveStats = async (next: Stats) => {
    setStats(next);
    try {
      await writeJson(FILES.stats, next);
    } catch {
      /* non-critical */
    }
  };

  const saveSettings = async (next: Settings) => {
    setSettings(next);
    try {
      await writeJson(FILES.settings, next);
    } catch {
      /* non-critical */
    }
  };

  /* ---------------- stats mutation ---------------- */
  const bumpCompleted = async (delta: number) => {
    const key = dayKey(new Date());
    const daily = [...stats.daily];
    const idx = daily.findIndex(d => d.date === key);
    if (idx >= 0) {
      daily[idx] = { ...daily[idx], completed: Math.max(0, daily[idx].completed + delta) };
    } else if (delta > 0) {
      daily.push({ date: key, completed: delta });
    }
    await saveStats({
      daily,
      totalCompleted: Math.max(0, stats.totalCompleted + delta)
    });
  };

  /* ---------------- task actions ---------------- */
     const addTask = async () => {
    const title = draft.trim();
    if (!title) return;

    const tags = draftTag
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);

    const task: Task = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      title,
      done: false,
      createdAt: Date.now(),
      dueDate: draftDue ? new Date(draftDue).getTime() : undefined,
      priority: draftPriority,
      tags
    };

    setDraft("");
    setDraftDue("");
    setDraftTag("");
    setDraftPriority("normal");

    if (settings.haptics) haptic("light");

    console.log(settings.notifications)
    if (settings.notifications && window.nativeCall) {
      try {
        await Vader.App.notify(title, ` was added to Orbit.` , 0.2);
      } catch (error){
        console.error(error)
        /* ignore */
      }
    }

    await saveTasks([task, ...tasks]);
    setMessage("Task added");
  };

  const toggleTask = async (id: string) => {
    const target = tasks.find(t => t.id === id);
    if (!target) return;
    const willBeDone = !target.done;
    const next = tasks.map(t =>
      t.id === id ? { ...t, done: willBeDone } : t
    );
    if (settings.haptics) haptic(willBeDone ? "success" : "light");
    await saveTasks(next);
    await bumpCompleted(willBeDone ? 1 : -1);
  };

  const deleteTask = async (id: string) => {
    const victim = tasks.find(t => t.id === id) || null;
    if (!victim) return;
    await saveTasks(tasks.filter(t => t.id !== id));
    if (settings.haptics) haptic("medium");
    setLastDeleted(victim);
    if (undoTimer) clearTimeout(undoTimer);
    const timer = setTimeout(() => setLastDeleted(null), 5000);
    setUndoTimer(timer);
  };

  const undoDelete = async () => {
    if (!lastDeleted) return;
    const restored = [lastDeleted, ...tasks].sort(
      (a, b) => b.createdAt - a.createdAt
    );
    setLastDeleted(null);
    if (undoTimer) clearTimeout(undoTimer);
    await saveTasks(restored);
  };

  const startEdit = (t: Task) => {
    setEditingId(t.id);
    setEditText(t.title);
  };

  const commitEdit = async () => {
    if (!editingId) return;
    const text = editText.trim();
    if (!text) {
      setEditingId(null);
      return;
    }
    const next = tasks.map(t =>
      t.id === editingId ? { ...t, title: text } : t
    );
    setEditingId(null);
    await saveTasks(next);
  };

  const clearCompleted = async () => {
    const before = completed;
    await saveTasks(tasks.filter(t => !t.done));
    if (settings.haptics) haptic("medium");
    if (before > 0) await bumpCompleted(-before);
  };

  /* ---------------- focus timer ---------------- */
  const focusTask = tasks.find(t => t.id === focusTaskId) || null;

  Vader.useEffect(() => {
    if (!focusRunning) return;
    const id = setInterval(() => {
      setFocusSeconds(s => {
        if (s <= 1) {
          setFocusRunning(false);
          if (settings.haptics) haptic("success");
          if (settings.notifications && window.nativeCall) {
            try {
              nativeRequest("notifications.schedule", {
                title: "Focus session complete",
                body: focusTask
                  ? `Nice work on "${focusTask.title}"`
                  : "Take a short break."
              });
            } catch {
              /* ignore */
            }
          }
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [focusRunning, focusTask, settings.haptics, settings.notifications]);

  const formatTimer = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  };

  /* ---------------- init ---------------- */
  Vader.useEffect(() => {
    injectGlobalCSS(colors);
  }, [settings.theme]);

  Vader.useEffect(() => {
    (async () => {
      const ready = await waitForBridge();
      setBridgeReady(ready);
      await Promise.all([loadAll(), loadDevice()]);
    })();
  }, []);
 const askedPermission = Vader.useRef(false);

Vader.useEffect(() => {
  (async () => {
    const ready = await waitForBridge();
    setBridgeReady(ready);

    await Promise.all([loadAll(), loadDevice()]);

    if (ready && window.nativeCall && !askedPermission.current) {
      askedPermission.current = true;
      try {
        const granted = await nativeRequest("notifications.permission");
        console.log("Notification permission:", granted);
      } catch (err) {
        console.error("Notification permission error:", err);
      }
    }
  })();
}, []);

  /* keyboard shortcuts */
  Vader.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (e.key === "n") {
        e.preventDefault();
        setTab("tasks");
        setTimeout(() => {
          const el = document.getElementById("orbit-task-input");
          el?.focus();
        }, 50);
      } else if (e.key === "1") setTab("overview");
      else if (e.key === "2") setTab("tasks");
      else if (e.key === "3") setTab("insights");
      else if (e.key === "4") setTab("device");
      else if (e.key === "5") setTab("settings");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* ---------------- export / import ---------------- */
  const exportJson = async () => {
    const bundle = { tasks, stats, settings, exportedAt: Date.now() };
    const content = JSON.stringify(bundle, null, 2);
    try {
      if (window.nativeCall) {
        await nativeRequest("share.text", {
          text: content,
          title: "ORBIT backup"
        });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(content);
      }
      setMessage("Backup exported");
    } catch {
      setMessage("Could not export backup");
    }
  };

  const importJson = async () => {
    let content: string | null = null;
    try {
      if (window.nativeCall) {
        content = await nativeRequest("clipboard.read");
      } else if (navigator.clipboard) {
        content = await navigator.clipboard.readText();
      }
    } catch {
      content = null;
    }
    if (!content) {
      setMessage("Clipboard empty or unavailable");
      return;
    }
    try {
      const parsed = JSON.parse(content);
      if (Array.isArray(parsed.tasks)) {
        await saveTasks(parsed.tasks);
      }
      if (parsed.stats) await saveStats(parsed.stats);
      if (parsed.settings) await saveSettings({ ...settings, ...parsed.settings });
      setMessage("Backup imported");
    } catch {
      setMessage("Invalid backup JSON");
    }
  };

  const resetAll = async () => {
    await saveTasks([]);
    await saveStats({ daily: [], totalCompleted: 0 });
    setMessage("All data reset");
  };

  /* ---------------- sub-components ---------------- */
  const Stat = ({
    label,
    value,
    color
  }: {
    label: string;
    value: string | number;
    color: string;
  }) => (
    <div
      style={{
        ...styles.card,
        flex: "1 1 84px",
        minWidth: "84px",
        padding: "12px 12px"
      }}
    >
      <div style={styles.muted}>{label}</div>
      <div
        style={{
          fontSize: "22px",
          fontWeight: 900,
          color,
          marginTop: "4px",
          lineHeight: 1
        }}
      >
        {value}
      </div>
    </div>
  );

  const PriorityDot = ({ p }: { p: Priority }) => (
    <span
      style={{
        width: "8px",
        height: "8px",
        borderRadius: "50%",
        background: priorityColor(p, colors),
        flexShrink: 0
      }}
    />
  );

  const navItems: [string, string][] = [
    ["overview", "Overview"],
    ["tasks", "Tasks"],
    ["insights", "Insights"],
    ["device", "Device"],
    ["settings", "Settings"]
  ];

  const statusColor = saving
    ? colors.accent
    : bridgeReady
      ? colors.green
      : colors.muted;
  const statusLabel = saving
    ? "Saving…"
    : bridgeReady
      ? "System online"
      : "Web preview";

  /* insights derived */
  const last7: DailyStat[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = dayKey(d);
    const found = stats.daily.find(s => s.date === key);
    last7.push({ date: key, completed: found ? found.completed : 0 });
  }
  const maxDay = Math.max(1, ...last7.map(d => d.completed));

  let streak = 0;
  for (let i = 0; i < 365; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = dayKey(d);
    const found = stats.daily.find(s => s.date === key);
    if (found && found.completed > 0) streak++;
    else if (i > 0) break;
  }

  const highOpen = tasks.filter(t => !t.done && t.priority === "high").length;
  const lowOpen = tasks.filter(t => !t.done && t.priority === "low").length;

  /* ================================================================ */
  /* Render                                                           */
  /* ================================================================ */
  return (
    <div style={styles.app}>
      <div style={styles.shell}>
        {/* HEADER */}
        <header style={styles.header}>
          <div style={styles.brandRow}>
            <div style={styles.brandIcon} aria-hidden="true">
              ◈
            </div>
            <div>
              <div style={styles.brand}>ORBIT Launcher</div>
              <div style={styles.muted}>Your personal command center</div>
            </div>
          </div>

          <div style={{ ...styles.statusPill, color: statusColor }} role="status">
            <span
              style={{
                width: "6px",
                height: "6px",
                borderRadius: "50%",
                background: statusColor,
                display: "inline-block"
              }}
            />
            {statusLabel}
          </div>
        </header>

        {/* NAV */}
        <nav style={styles.nav} role="tablist" aria-label="Sections">
          {navItems.map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              style={{
                ...styles.navButton,
                ...(tab === id ? styles.navButtonActive : {})
              }}
            >
              {label}
            </button>
          ))}
        </nav>

        {/* CONTENT */}
        <div style={styles.content}>
          {/* ================= OVERVIEW ================= */}
          {tab === "overview" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div>
                <h1 style={styles.h1}>Welcome back.</h1>
                <div style={styles.muted}>
                  {dueToday > 0
                    ? `${dueToday} task${dueToday > 1 ? "s" : ""} due today.`
                    : "You're all caught up on due dates."}
                </div>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                <Stat label="Total" value={tasks.length} color={colors.text} />
                <Stat label="Active" value={remaining} color={colors.accent} />
                <Stat label="Done" value={completed} color={colors.green} />
                <Stat label="Due" value={dueToday} color={colors.amber} />
              </div>

              {/* progress */}
              <section style={styles.card}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "10px"
                  }}
                >
                  <strong style={{ fontSize: "13px" }}>Today's progress</strong>
                  <span style={{ color: colors.accent, fontWeight: 800, fontSize: "13px" }}>
                    {tasks.length
                      ? Math.round((completed / tasks.length) * 100)
                      : 0}
                    %
                  </span>
                </div>
                <div
                  style={{
                    height: "7px",
                    background: colors.background,
                    borderRadius: "20px",
                    overflow: "hidden"
                  }}
                >
                  <div
                    style={{
                      width: `${tasks.length ? (completed / tasks.length) * 100 : 0
                        }%`,
                      height: "100%",
                      background: `linear-gradient(90deg, ${colors.accent}, #b7adff)`,
                      borderRadius: "20px",
                      transition: "width 0.35s ease"
                    }}
                  />
                </div>
              </section>

              {/* quick capture */}
              <section style={styles.card}>
                <strong style={{ fontSize: "13px" }}>Quick capture</strong>
                <p style={{ ...styles.muted, margin: "4px 0 10px" }}>
                  Add a task with optional due date, priority and tags.
                </p>

                <input
                  value={draft}
                  onChange={(e: any) => setDraft(e.target.value)}
                  onKeyDown={(e: any) => {
                    if (e.key === "Enter") addTask();
                  }}
                  placeholder="What needs to get done?"
                  style={{ ...styles.input, marginBottom: "8px" }}
                />

                <div style={{ display: "flex", gap: "8px", marginBottom: "8px" }}>
                  <input
                    type="date"
                    value={draftDue}
                    onChange={(e: any) => setDraftDue(e.target.value)}
                    style={{ ...styles.input, flex: 1 }}
                  />
                  <select
                    value={draftPriority}
                    onChange={(e: any) => setDraftPriority(e.target.value)}
                    style={{ ...styles.select, flex: 1 }}
                  >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                  </select>
                </div>

                <div style={{ display: "flex", gap: "8px" }}>
                  <input
                    value={draftTag}
                    onChange={(e: any) => setDraftTag(e.target.value)}
                    placeholder="tags (comma separated)"
                    style={{ ...styles.input, flex: 1 }}
                  />
                  <button
                    onClick={addTask}
                    style={styles.button}
                    disabled={!draft.trim()}
                  >
                    + Add
                  </button>
                </div>
              </section>

              {/* focus timer */}
              <section style={styles.card}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "8px"
                  }}
                >
                  <strong style={{ fontSize: "13px" }}>Focus timer</strong>
                  <span style={styles.chip}>Pomodoro</span>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    flexWrap: "wrap"
                  }}
                >
                  <div
                    style={{
                      fontSize: "36px",
                      fontWeight: 900,
                      letterSpacing: "-1px",
                      color: focusRunning ? colors.accent : colors.text,
                      fontVariantNumeric: "tabular-nums"
                    }}
                  >
                    {formatTimer(focusSeconds)}
                  </div>

                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    <button
                      onClick={() => {
                        setFocusRunning(r => !r);
                        if (settings.haptics) haptic("light");
                      }}
                      style={{
                        ...styles.button,
                        background: focusRunning ? colors.panelLight : colors.accent,
                        color: focusRunning ? colors.text : "#fff"
                      }}
                    >
                      {focusRunning ? "Pause" : "Start"}
                    </button>
                    <button
                      onClick={() => {
                        setFocusRunning(false);
                        setFocusSeconds(25 * 60);
                      }}
                      style={styles.ghostButton}
                    >
                      Reset
                    </button>
                    <button
                      onClick={() => {
                        setFocusRunning(false);
                        setFocusSeconds(5 * 60);
                      }}
                      style={styles.ghostButton}
                    >
                      5 min
                    </button>
                  </div>
                </div>

                <div style={{ marginTop: "10px" }}>
                  <select
                    value={focusTaskId || ""}
                    onChange={(e: any) =>
                      setFocusTaskId(e.target.value || null)
                    }
                    style={{ ...styles.select, width: "100%" }}
                  >
                    <option value="">No task selected</option>
                    {tasks
                      .filter(t => !t.done)
                      .map(t => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                  </select>
                  {focusTask && (
                    <div style={{ ...styles.muted, marginTop: "6px" }}>
                      Focusing on: <strong style={{ color: colors.text }}>{focusTask.title}</strong>
                    </div>
                  )}
                </div>
              </section>

              {/* recent */}
              <section style={styles.card}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "8px"
                  }}
                >
                  <strong style={{ fontSize: "13px" }}>Recent tasks</strong>
                  {tasks.length > 4 && (
                    <button
                      onClick={() => setTab("tasks")}
                      style={{
                        background: "transparent",
                        border: "none",
                        color: colors.accent,
                        fontWeight: 700,
                        fontSize: "12px",
                        cursor: "pointer"
                      }}
                    >
                      View all →
                    </button>
                  )}
                </div>

                {tasks.length === 0 && (
                  <p style={{ ...styles.muted, marginTop: "8px" }}>
                    Nothing here yet. Add your first task above.
                  </p>
                )}

                {tasks.slice(0, 4).map(task => (
                  <div
                    key={task.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      padding: "10px 0",
                      borderBottom: `1px solid ${colors.border}`
                    }}
                  >
                    <PriorityDot p={task.priority} />
                    <span
                      style={{
                        color: task.done ? colors.green : colors.muted,
                        fontSize: "13px"
                      }}
                    >
                      {task.done ? "✓" : "○"}
                    </span>
                    <span
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: "13px",
                        overflowWrap: "anywhere",
                        textDecoration: task.done ? "line-through" : "none",
                        color: task.done ? colors.muted : colors.text
                      }}
                    >
                      {task.title}
                    </span>
                    {task.dueDate && (
                      <span
                        style={{
                          fontSize: "10px",
                          fontWeight: 700,
                          color: dueTone(task.dueDate, colors)
                        }}
                      >
                        {formatDue(task.dueDate)}
                      </span>
                    )}
                  </div>
                ))}
              </section>
            </div>
          )}

          {/* ================= TASKS ================= */}
          {tab === "tasks" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div>
                <h1 style={styles.h1}>My tasks</h1>
                <div style={styles.muted}>
                  {remaining} active · {completed} done
                </div>
              </div>

              {/* add row */}
              <div style={{ display: "flex", gap: "8px" }}>
                <input
                  id="orbit-task-input"
                  value={draft}
                  onChange={(e: any) => setDraft(e.target.value)}
                  onKeyDown={(e: any) => {
                    if (e.key === "Enter") addTask();
                  }}
                  placeholder="Add a new task…"
                  style={{ ...styles.input, flex: 1 }}
                />
                <button
                  onClick={addTask}
                  style={styles.button}
                  disabled={!draft.trim()}
                >
                  Add
                </button>
              </div>

              {/* filter + search + sort */}
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                {(["all", "active", "done"] as const).map(f => (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
                    style={{
                      ...styles.chip,
                      cursor: "pointer",
                      background: filter === f ? colors.accent : colors.panelLight,
                      color: filter === f ? "#fff" : colors.muted,
                      border: `1px solid ${filter === f ? colors.accent : colors.border
                        }`,
                      padding: "6px 12px",
                      fontSize: "11px"
                    }}
                  >
                    {f === "all" ? "All" : f === "active" ? "Active" : "Done"}
                  </button>
                ))}

                <select
                  value={sortBy}
                  onChange={(e: any) => setSortBy(e.target.value)}
                  style={{ ...styles.select, padding: "6px 8px", fontSize: "11px" }}
                >
                  <option value="created">Newest</option>
                  <option value="due">By due date</option>
                  <option value="priority">By priority</option>
                </select>
              </div>

              <input
                value={query}
                onChange={(e: any) => setQuery(e.target.value)}
                placeholder="Search tasks, tags…"
                style={styles.input}
              />

              {/* list */}
              <div style={styles.card}>
                {loading ? (
                  <p style={styles.muted}>Loading tasks…</p>
                ) : filtered.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "28px 10px" }}>
                    <div style={{ fontSize: "30px", marginBottom: "6px" }}>✦</div>
                    <strong>
                      {tasks.length === 0 ? "All clear." : "No matches."}
                    </strong>
                    <p style={{ ...styles.muted, marginTop: "4px" }}>
                      {tasks.length === 0
                        ? "Add a task to get started."
                        : "Try a different filter or search."}
                    </p>
                  </div>
                ) : (
                  filtered.map((task, idx, arr) => (
                    <div
                      key={task.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "10px",
                        padding: "11px 0",
                        borderBottom:
                          idx < arr.length - 1
                            ? `1px solid ${colors.border}`
                            : "none"
                      }}
                    >
                      <button
                        onClick={() => toggleTask(task.id)}
                        aria-label={task.done ? "Mark incomplete" : "Mark complete"}
                        aria-pressed={task.done}
                        style={{
                          width: "28px",
                          height: "28px",
                          flexShrink: 0,
                          borderRadius: "8px",
                          border: `1.5px solid ${task.done ? colors.green : colors.border
                            }`,
                          background: task.done ? colors.green : "transparent",
                          color: task.done ? "#000" : colors.text,
                          cursor: "pointer",
                          display: "grid",
                          placeItems: "center",
                          fontSize: "13px",
                          fontWeight: 900
                        }}
                      >
                        {task.done ? "✓" : ""}
                      </button>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        {editingId === task.id ? (
                          <input
                            value={editText}
                            onChange={(e: any) => setEditText(e.target.value)}
                            onBlur={commitEdit}
                            onKeyDown={(e: any) => {
                              if (e.key === "Enter") commitEdit();
                              if (e.key === "Escape") setEditingId(null);
                            }}
                            autoFocus
                            style={{ ...styles.input, padding: "6px 8px", fontSize: "13px" }}
                          />
                        ) : (
                          <div
                            onDoubleClick={() => startEdit(task)}
                            style={{
                              fontSize: "13px",
                              overflowWrap: "anywhere",
                              textDecoration: task.done ? "line-through" : "none",
                              color: task.done ? colors.muted : colors.text,
                              cursor: "text"
                            }}
                          >
                            {task.title}
                          </div>
                        )}

                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "6px",
                            marginTop: "4px",
                            flexWrap: "wrap"
                          }}
                        >
                          <PriorityDot p={task.priority} />
                          {task.dueDate && (
                            <span
                              style={{
                                fontSize: "10px",
                                fontWeight: 700,
                                color: dueTone(task.dueDate, colors)
                              }}
                            >
                              {formatDue(task.dueDate)}
                            </span>
                          )}
                          {task.tags.map(tag => (
                            <span key={tag} style={styles.chip}>
                              #{tag}
                            </span>
                          ))}
                        </div>
                      </div>

                      {editingId !== task.id && (
                        <button
                          onClick={() => startEdit(task)}
                          aria-label="Edit task"
                          style={{
                            background: "transparent",
                            color: colors.muted,
                            border: "none",
                            padding: "8px",
                            cursor: "pointer",
                            fontSize: "12px",
                            fontWeight: 700
                          }}
                        >
                          Edit
                        </button>
                      )}

                      <button
                        onClick={() => deleteTask(task.id)}
                        aria-label="Delete task"
                        style={{
                          background: "transparent",
                          color: colors.red,
                          border: "none",
                          padding: "8px",
                          cursor: "pointer",
                          fontSize: "12px",
                          fontWeight: 700
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))
                )}

                {completed > 0 && (
                  <button
                    onClick={clearCompleted}
                    style={{
                      ...styles.ghostButton,
                      marginTop: "12px",
                      width: "100%",
                      color: colors.muted
                    }}
                  >
                    Clear {completed} completed
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ================= INSIGHTS ================= */}
          {tab === "insights" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div>
                <h1 style={styles.h1}>Insights</h1>
                <div style={styles.muted}>
                  Your momentum over the last week.
                </div>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                <Stat label="Streak" value={`${streak}d`} color={colors.amber} />
                <Stat
                  label="All-time done"
                  value={stats.totalCompleted}
                  color={colors.green}
                />
                <Stat label="High open" value={highOpen} color={colors.red} />
                <Stat label="Low open" value={lowOpen} color={colors.muted} />
              </div>

              <section style={styles.card}>
                <strong style={{ fontSize: "13px" }}>Last 7 days</strong>
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-end",
                    gap: "8px",
                    height: "120px",
                    marginTop: "12px"
                  }}
                >
                  {last7.map(d => {
                    const h = Math.max(4, (d.completed / maxDay) * 100);
                    const label = new Date(d.date).toLocaleDateString(undefined, {
                      weekday: "short"
                    });
                    return (
                      <div
                        key={d.date}
                        style={{
                          flex: 1,
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "center",
                          gap: "6px",
                          height: "100%",
                          justifyContent: "flex-end"
                        }}
                      >
                        <div
                          style={{
                            fontSize: "10px",
                            fontWeight: 700,
                            color: d.completed > 0 ? colors.accent : colors.muted
                          }}
                        >
                          {d.completed}
                        </div>
                        <div
                          style={{
                            width: "100%",
                            maxWidth: "28px",
                            height: `${h}%`,
                            borderRadius: "6px 6px 0 0",
                            background:
                              d.completed > 0
                                ? `linear-gradient(180deg, ${colors.accent}, #b7adff)`
                                : colors.panelLight,
                            transition: "height 0.3s ease"
                          }}
                        />
                        <div style={{ fontSize: "10px", color: colors.muted }}>
                          {label}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section style={styles.card}>
                <strong style={{ fontSize: "13px" }}>Priority breakdown</strong>
                <div style={{ marginTop: "10px", display: "flex", flexDirection: "column", gap: "8px" }}>
                  {(
                    [
                      ["high", colors.red],
                      ["normal", colors.accent],
                      ["low", colors.muted]
                    ] as [Priority, string][]
                  ).map(([p, c]) => {
                    const count = tasks.filter(t => !t.done && t.priority === p).length;
                    const pct = remaining ? (count / remaining) * 100 : 0;
                    return (
                      <div key={p}>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            fontSize: "11px",
                            marginBottom: "4px"
                          }}
                        >
                          <span style={{ textTransform: "capitalize", color: colors.muted }}>
                            {p}
                          </span>
                          <strong style={{ color: c }}>{count}</strong>
                        </div>
                        <div
                          style={{
                            height: "6px",
                            background: colors.background,
                            borderRadius: "20px",
                            overflow: "hidden"
                          }}
                        >
                          <div
                            style={{
                              width: `${pct}%`,
                              height: "100%",
                              background: c,
                              borderRadius: "20px",
                              transition: "width 0.3s"
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          )}

          {/* ================= DEVICE ================= */}
          {tab === "device" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div>
                <h1 style={styles.h1}>Device center</h1>
                <div style={styles.muted}>
                  Information reported by the Vader native runtime.
                </div>
              </div>

              <div style={styles.card}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    marginBottom: "8px"
                  }}
                >
                  <div
                    style={{
                      width: "40px",
                      height: "40px",
                      borderRadius: "12px",
                      background: colors.accentSoft,
                      color: colors.accent,
                      display: "grid",
                      placeItems: "center",
                      fontSize: "20px"
                    }}
                  >
                    ◈
                  </div>
                  <div>
                    <div
                      style={{
                        fontSize: "17px",
                        fontWeight: 900,
                        textTransform: "capitalize"
                      }}
                    >
                      {device.platform}
                    </div>
                    <div style={styles.muted}>Vader native environment</div>
                  </div>
                </div>

                {(
                  [
                    ["Platform", device.platform],
                    ["OS version", device.version],
                    ["Architecture", device.architecture],
                    ["Application ID", device.appId],
                    ["App version", device.appVersion],
                    ["Battery", device.battery],
                    ["Network", device.network],
                    ["Storage", device.storage],
                    ["Native bridge", window.nativeCall ? "Available" : "Unavailable"]
                  ] as [string, string][]
                ).map(([label, value], i, arr) => (
                  <div
                    key={label}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "10px",
                      padding: "10px 0",
                      borderBottom:
                        i < arr.length - 1 ? `1px solid ${colors.border}` : "none"
                    }}
                  >
                    <span style={styles.muted}>{label}</span>
                    <strong
                      style={{
                        fontSize: "12px",
                        overflowWrap: "anywhere",
                        textAlign: "right"
                      }}
                    >
                      {value}
                    </strong>
                  </div>
                ))}

                <div style={{ display: "flex", gap: "8px", marginTop: "12px" }}>
                  <button
                    onClick={loadDevice}
                    style={{ ...styles.button, flex: 1 }}
                  >
                    Refresh
                  </button>
                  <button
                    onClick={async () => {
                      const summary = Object.entries(device)
                        .map(([k, v]) => `${k}: ${v}`)
                        .join("\n");
                      try {
                        if (window.nativeCall) {
                          await nativeRequest("share.text", {
                            text: summary,
                            title: "ORBIT device info"
                          });
                        } else if (navigator.clipboard) {
                          await navigator.clipboard.writeText(summary);
                        }
                        setMessage("Device info copied");
                      } catch {
                        setMessage("Could not share device info");
                      }
                    }}
                    style={{ ...styles.ghostButton, flex: 1 }}
                  >
                    Copy
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ================= SETTINGS ================= */}
          {tab === "settings" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div>
                <h1 style={styles.h1}>Settings</h1>
                <div style={styles.muted}>Preferences and data tools.</div>
              </div>

              <section style={styles.card}>
                <strong style={{ fontSize: "13px" }}>Appearance</strong>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginTop: "10px"
                  }}
                >
                  <span style={styles.muted}>Theme</span>
                  <div style={{ display: "flex", gap: "6px" }}>
                    {(["dark", "light"] as Theme[]).map(t => (
                      <button
                        key={t}
                        onClick={() => saveSettings({ ...settings, theme: t })}
                        style={{
                          ...styles.chip,
                          cursor: "pointer",
                          background:
                            settings.theme === t ? colors.accent : colors.panelLight,
                          color: settings.theme === t ? "#fff" : colors.muted,
                          border: `1px solid ${settings.theme === t ? colors.accent : colors.border
                            }`,
                          padding: "6px 12px",
                          fontSize: "11px",
                          textTransform: "capitalize"
                        }}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
              </section>

              <section style={styles.card}>
                <strong style={{ fontSize: "13px" }}>Feedback</strong>
                {(
                  [
                    ["Haptics", "haptics"],
                    ["Notifications", "notifications"]
                  ] as [string, keyof Settings][]
                ).map(([label, key]) => (
                  <div
                    key={key}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginTop: "12px"
                    }}
                  >
                    <span style={styles.muted}>{label}</span>
                    <button
                      onClick={() =>
                        saveSettings({
                          ...settings,
                          [key]: !(settings[key] as boolean)
                        })
                      }
                      aria-pressed={Boolean(settings[key])}
                      style={{
                        width: "46px",
                        height: "26px",
                        borderRadius: "999px",
                        border: "none",
                        background: settings[key] ? colors.accent : colors.panelLight,
                        position: "relative",
                        cursor: "pointer",
                        transition: "background 0.2s"
                      }}
                    >
                      <span
                        style={{
                          position: "absolute",
                          top: "3px",
                          left: settings[key] ? "23px" : "3px",
                          width: "20px",
                          height: "20px",
                          borderRadius: "50%",
                          background: "#fff",
                          transition: "left 0.2s"
                        }}
                      />
                    </button>
                  </div>
                ))}
              </section>

              <section style={styles.card}>
                <strong style={{ fontSize: "13px" }}>Data</strong>
                <p style={{ ...styles.muted, margin: "4px 0 10px" }}>
                  Backup or restore everything via clipboard / share sheet.
                </p>
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <button onClick={exportJson} style={{ ...styles.button, width: "100%" }}>
                    Export backup
                  </button>
                  <button onClick={importJson} style={{ ...styles.ghostButton, width: "100%" }}>
                    Import from clipboard
                  </button>
                  <button
                    onClick={resetAll}
                    style={{
                      ...styles.ghostButton,
                      width: "100%",
                      color: colors.red,
                      borderColor: colors.red
                    }}
                  >
                    Reset all data
                  </button>
                </div>
              </section>
            </div>
          )}
        </div>

        {/* UNDO TOAST */}
        {lastDeleted && (
          <div
            style={{
              position: "absolute",
              left: "16px",
              right: "16px",
              bottom: "calc(var(--safe-bottom, 0px) + 56px)",
              background: colors.panelLight,
              border: `1px solid ${colors.border}`,
              borderRadius: "12px",
              padding: "10px 14px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontSize: "13px",
              boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
              zIndex: 20
            }}
          >
            <span>Task deleted</span>
            <button
              onClick={undoDelete}
              style={{
                background: "transparent",
                border: "none",
                color: colors.accent,
                fontWeight: 800,
                fontSize: "13px",
                cursor: "pointer"
              }}
            >
              Undo
            </button>
          </div>
        )}

        {/* FOOTER */}
        <footer style={styles.footer}>
          <span>ORBIT · POWERED BY VADERJS</span>
          <span>{message || (saving ? "Saving…" : "Ready")}</span>
        </footer>
      </div>
    </div>
  );
}

Vader.render(Vader.createElement(App), document.getElementById("app"));

export default App;