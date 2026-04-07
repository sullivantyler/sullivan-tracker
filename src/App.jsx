import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const STORAGE_KEY = 'sullivan-solutions-project-tracker-v3';
const STORE_VERSION = 1;

function getDesktopApi() {
  if (typeof window !== 'undefined' && window.trackerDesktop) {
    return window.trackerDesktop;
  }
  return null;
}

function buildStorePayload(projects) {
  return {
    version: STORE_VERSION,
    projects,
    lastSavedAt: new Date().toISOString(),
  };
}

function formatSavedAt(value) {
  if (!value) return 'Not saved yet';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not saved yet';
  return date.toLocaleString();
}

const STATUS_OPTIONS = [
  'New Request',
  'Preparing',
  'Submitted',
  'In Review',
  'Revisions Needed',
  'Approved',
  'Completed',
  'On Hold',
];

const PHASE_OPTIONS = [
  'Intake',
  'Site Review',
  'Plan Prep',
  'Permit Submission',
  'Town Review',
  'Revision Cycle',
  'Approval',
  'Closeout',
];

const PRIORITY_OPTIONS = ['Low', 'Medium', 'High', 'Critical'];

const PAYMENT_STATUS_OPTIONS = [
  'Waiting Deposit',
  'Deposit Received',
  'Waiting on Final Payment',
  'Paid in Full',
];

const SORT_OPTIONS = [
  { value: 'updated-desc', label: 'Recently Updated' },
  { value: 'due-asc', label: 'Due Date' },
  { value: 'priority-desc', label: 'Priority' },
  { value: 'builder-asc', label: 'Builder' },
  { value: 'town-asc', label: 'Town' },
  { value: 'progress-desc', label: 'Progress' },
];

const EMPTY_PROJECT = {
  builder: '',
  town: '',
  address: '',
  phase: PHASE_OPTIONS[0],
  status: STATUS_OPTIONS[0],
  priority: 'Medium',
  dueDate: '',
  filesNeeded: '',
  notes: '',
  checklistInput: '',
  paymentStatus: 'Waiting Deposit',
  depositNeeded: '',
  depositReceived: '',
  finalNeeded: '',
  finalReceived: '',
};

function uid() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function clampPercent(value) {
  if (Number.isNaN(value) || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function toCurrency(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '$0';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(num);
}

function parseMoney(value) {
  const numeric = Number(String(value).replace(/[^\d.-]/g, ''));
  return Number.isFinite(numeric) ? numeric : 0;
}

function daysUntil(dateString) {
  if (!dateString) return null;
  const today = new Date();
  const due = new Date(dateString);
  today.setHours(0, 0, 0, 0);
  due.setHours(0, 0, 0, 0);
  const diff = due.getTime() - today.getTime();
  return Math.round(diff / (1000 * 60 * 60 * 24));
}

function formatDueLabel(dateString) {
  if (!dateString) return 'No due date';
  const delta = daysUntil(dateString);
  if (delta === null) return 'No due date';
  if (delta < 0) return `${Math.abs(delta)} day${Math.abs(delta) === 1 ? '' : 's'} overdue`;
  if (delta === 0) return 'Due today';
  if (delta === 1) return 'Due tomorrow';
  return `Due in ${delta} days`;
}

function getPriorityWeight(priority) {
  return {
    Low: 1,
    Medium: 2,
    High: 3,
    Critical: 4,
  }[priority] || 0;
}

function createChecklistItems(rawInput) {
  return String(rawInput || '')
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((label) => ({ id: uid(), label, done: false }));
}

function getProjectProgress(project) {
  const checklist = Array.isArray(project.checklist) ? project.checklist : [];
  const checklistPercent = checklist.length
    ? (checklist.filter((item) => item.done).length / checklist.length) * 100
    : 0;

  const phasePercent = {
    Intake: 8,
    'Site Review': 18,
    'Plan Prep': 32,
    'Permit Submission': 48,
    'Town Review': 62,
    'Revision Cycle': 74,
    Approval: 90,
    Closeout: 100,
  }[project.phase] || 0;

  const statusPercent = {
    'New Request': 6,
    Preparing: 18,
    Submitted: 36,
    'In Review': 58,
    'Revisions Needed': 50,
    Approved: 88,
    Completed: 100,
    'On Hold': 22,
  }[project.status] || 0;

  const dueBoost = project.dueDate ? 4 : 0;
  return clampPercent(Math.round((checklistPercent * 0.45) + (phasePercent * 0.3) + (statusPercent * 0.25) + dueBoost));
}

function getPaymentProgress(project) {
  const depositNeeded = parseMoney(project.depositNeeded);
  const depositReceived = parseMoney(project.depositReceived);
  const finalNeeded = parseMoney(project.finalNeeded);
  const finalReceived = parseMoney(project.finalReceived);
  const totalNeeded = depositNeeded + finalNeeded;
  const totalReceived = depositReceived + finalReceived;

  if (project.paymentStatus === 'Paid in Full') return 100;
  if (totalNeeded <= 0) {
    if (project.paymentStatus === 'Deposit Received') return 35;
    if (project.paymentStatus === 'Waiting on Final Payment') return 70;
    return 0;
  }

  return clampPercent(Math.round((totalReceived / totalNeeded) * 100));
}

function buildProjectFromForm(form, existingProject) {
  const existingChecklist = existingProject?.checklist || [];
  const newChecklist = createChecklistItems(form.checklistInput);
  return {
    id: existingProject?.id || uid(),
    builder: form.builder.trim(),
    town: form.town.trim(),
    address: form.address.trim(),
    phase: form.phase,
    status: form.status,
    priority: form.priority,
    dueDate: form.dueDate,
    filesNeeded: form.filesNeeded.trim(),
    notes: form.notes.trim(),
    checklist:
      newChecklist.length > 0
        ? newChecklist
        : existingChecklist,
    paymentStatus: form.paymentStatus,
    depositNeeded: form.depositNeeded,
    depositReceived: form.depositReceived,
    finalNeeded: form.finalNeeded,
    finalReceived: form.finalReceived,
    createdAt: existingProject?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function StatCard({ label, value, subValue, icon, glow }) {
  return (
    <div className="stat-card" style={{ '--glow': glow }}>
      <div className="stat-card__head">
        <span className="stat-card__icon">{icon}</span>
        <span className="stat-card__label">{label}</span>
      </div>
      <div className="stat-card__value">{value}</div>
      <div className="stat-card__sub">{subValue}</div>
    </div>
  );
}

function ProgressBar({ label, value, tone = 'blue' }) {
  return (
    <div className="progress-block">
      <div className="progress-block__top">
        <span>{label}</span>
        <span>{value}%</span>
      </div>
      <div className={`progress-shell progress-shell--${tone}`}>
        <div className="progress-fill" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

function Pill({ children, tone = 'neutral' }) {
  return <span className={`pill pill--${tone}`}>{children}</span>;
}

export default function App() {
  const desktopApi = useMemo(() => getDesktopApi(), []);
  const saveTimeoutRef = useRef(null);
  const formRef = useRef(null);

  const [projects, setProjects] = useState([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [priorityFilter, setPriorityFilter] = useState('All');
  const [paymentFilter, setPaymentFilter] = useState('All');
  const [sortBy, setSortBy] = useState('updated-desc');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [draggedId, setDraggedId] = useState(null);
  const [activeView, setActiveView] = useState('dashboard');
  const [form, setForm] = useState(EMPTY_PROJECT);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [lastSavedAt, setLastSavedAt] = useState('');
  const [appVersion, setAppVersion] = useState('');
  const [updateStatus, setUpdateStatus] = useState({
    type: 'idle',
    message: '',
    version: '',
    progress: 0,
  });

  useEffect(() => {
    let mounted = true;

    const demoProjects = [
      {
        id: uid(),
        builder: 'Blue Horizon Pools',
        town: 'Longmeadow',
        address: '18 Evergreen Ridge Dr',
        phase: 'Town Review',
        status: 'In Review',
        priority: 'High',
        dueDate: new Date(Date.now() + 1000 * 60 * 60 * 24 * 4).toISOString().slice(0, 10),
        filesNeeded: 'Stamped plans, drain detail, fencing spec',
        notes: 'Town requested updated setback dimensions. Builder wants response before Friday.',
        checklist: [
          { id: uid(), label: 'Confirm survey is latest revision', done: true },
          { id: uid(), label: 'Upload stamped structural sheet', done: true },
          { id: uid(), label: 'Send revised drain note to builder', done: false },
          { id: uid(), label: 'Town follow-up call', done: false },
        ],
        paymentStatus: 'Waiting on Final Payment',
        depositNeeded: '1200',
        depositReceived: '1200',
        finalNeeded: '1800',
        finalReceived: '800',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: uid(),
        builder: 'Granite State Outdoor Living',
        town: 'Hadley',
        address: '204 River Meadow Ln',
        phase: 'Plan Prep',
        status: 'Preparing',
        priority: 'Critical',
        dueDate: new Date(Date.now() - 1000 * 60 * 60 * 24 * 2).toISOString().slice(0, 10),
        filesNeeded: 'Lot coverage worksheet, septic offsets, grading plan',
        notes: 'Need final lot line confirmation before submission. Owner pushing for rush turnaround.',
        checklist: [
          { id: uid(), label: 'Collect plot plan', done: true },
          { id: uid(), label: 'Verify septic clearance', done: false },
          { id: uid(), label: 'Prepare permit packet', done: false },
        ],
        paymentStatus: 'Deposit Received',
        depositNeeded: '1500',
        depositReceived: '1500',
        finalNeeded: '2200',
        finalReceived: '0',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];

    async function boot() {
      try {
        if (!desktopApi) {
          const saved = localStorage.getItem(STORAGE_KEY);
          if (saved) {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed)) {
              if (mounted) {
                setProjects(parsed);
                setLastSavedAt(new Date().toISOString());
                setIsHydrated(true);
              }
              return;
            }
          }

          if (mounted) {
            setProjects(demoProjects);
            setIsHydrated(true);
          }
          return;
        }

        const [meta, store] = await Promise.all([
          desktopApi.getMeta(),
          desktopApi.loadStore(),
        ]);

        if (!mounted) return;

        const loadedProjects = Array.isArray(store?.projects) ? store.projects : [];
        const nextProjects = loadedProjects.length > 0 ? loadedProjects : demoProjects;

        setAppVersion(meta?.version || '');
        setProjects(nextProjects);
        setLastSavedAt(store?.lastSavedAt || '');
        setIsHydrated(true);
      } catch (error) {
        console.error('Failed to boot app:', error);
        if (mounted) {
          setSaveError('Could not load saved projects.');
          setProjects(demoProjects);
          setIsHydrated(true);
        }
      }
    }

    boot();

    return () => {
      mounted = false;
    };
  }, [desktopApi]);

  const saveProjectsNow = useCallback(async (nextProjects) => {
    try {
      setIsSaving(true);
      setSaveError('');

      if (!desktopApi) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(nextProjects));
        setLastSavedAt(new Date().toISOString());
        return;
      }

      const saved = await desktopApi.saveStore(buildStorePayload(nextProjects));
      setLastSavedAt(saved?.lastSavedAt || new Date().toISOString());
    } catch (error) {
      console.error('Failed to save projects:', error);
      setSaveError('Save failed. Export a backup.');
    } finally {
      setIsSaving(false);
    }
  }, [desktopApi]);

  useEffect(() => {
    if (!isHydrated) return;

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    saveTimeoutRef.current = setTimeout(() => {
      saveProjectsNow(projects);
    }, 250);

    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, [projects, isHydrated, saveProjectsNow]);

  useEffect(() => {
    const root = document.documentElement;
    const body = document.body;
    root.style.height = '100%';
    body.style.height = '100%';
    body.style.margin = '0';
    body.style.background = '#07111f';
    body.style.overflow = 'hidden';
    const appRoot = document.getElementById('root');
    if (appRoot) {
      appRoot.style.height = '100dvh';
      appRoot.style.width = '100vw';
      appRoot.style.maxWidth = '100vw';
      appRoot.style.margin = '0';
      appRoot.style.padding = '0';
      appRoot.style.background = 'transparent';
    }

    return () => {
      body.style.overflow = '';
    };
  }, []);

  const projectMetrics = useMemo(() => {
    const overdue = projects.filter((project) => {
      const delta = daysUntil(project.dueDate);
      return delta !== null && delta < 0 && project.status !== 'Completed';
    }).length;

    const totalRevenueNeeded = projects.reduce(
      (sum, project) => sum + parseMoney(project.depositNeeded) + parseMoney(project.finalNeeded),
      0,
    );

    const totalRevenueReceived = projects.reduce(
      (sum, project) => sum + parseMoney(project.depositReceived) + parseMoney(project.finalReceived),
      0,
    );

    const active = projects.filter((project) => project.status !== 'Completed').length;
    const completed = projects.filter((project) => project.status === 'Completed').length;

    return {
      overdue,
      active,
      completed,
      totalRevenueNeeded,
      totalRevenueReceived,
    };
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const query = search.trim().toLowerCase();

    const next = projects.filter((project) => {
      const matchesSearch = !query || [
        project.builder,
        project.town,
        project.address,
        project.phase,
        project.status,
        project.priority,
        project.notes,
        project.filesNeeded,
      ]
        .join(' ')
        .toLowerCase()
        .includes(query);

      const matchesStatus = statusFilter === 'All' || project.status === statusFilter;
      const matchesPriority = priorityFilter === 'All' || project.priority === priorityFilter;
      const matchesPayment = paymentFilter === 'All' || project.paymentStatus === paymentFilter;

      return matchesSearch && matchesStatus && matchesPriority && matchesPayment;
    });

    const sorted = [...next].sort((a, b) => {
      switch (sortBy) {
        case 'due-asc': {
          const aTime = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
          const bTime = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
          return aTime - bTime;
        }
        case 'priority-desc':
          return getPriorityWeight(b.priority) - getPriorityWeight(a.priority);
        case 'builder-asc':
          return a.builder.localeCompare(b.builder);
        case 'town-asc':
          return a.town.localeCompare(b.town);
        case 'progress-desc':
          return getProjectProgress(b) - getProjectProgress(a);
        case 'updated-desc':
        default:
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      }
    });

    return sorted;
  }, [projects, search, statusFilter, priorityFilter, paymentFilter, sortBy]);

  const handleExportBackup = useCallback(async () => {
    try {
      setSaveError('');
      const payload = buildStorePayload(projects);

      if (!desktopApi) {
        const blob = new Blob([JSON.stringify(payload, null, 2)], {
          type: 'application/json',
        });
        const url = URL.createObjectURL(blob);
        const anchorEl = document.createElement('a');
        anchorEl.href = url;
        anchorEl.download = 'sullivan-tracker-backup.json';
        anchorEl.click();
        URL.revokeObjectURL(url);
        return;
      }

      await desktopApi.exportBackup(payload);
    } catch (error) {
      console.error('Export failed:', error);
      setSaveError('Export failed.');
    }
  }, [desktopApi, projects]);

  const handleImportBackup = useCallback(async () => {
    try {
      setSaveError('');

      if (!desktopApi) {
        setSaveError('Import backup works in the desktop app only.');
        return;
      }

      const result = await desktopApi.importBackup();
      if (!result || result.canceled) return;

      setProjects(Array.isArray(result.store?.projects) ? result.store.projects : []);
      setLastSavedAt(result.store?.lastSavedAt || '');
    } catch (error) {
      console.error('Import failed:', error);
      setSaveError('Import failed.');
    }
  }, [desktopApi]);

  const handleInstallUpdate = useCallback(async () => {
    if (!desktopApi) return;

    const result = await desktopApi.installUpdate();
    if (!result?.ok) {
      setUpdateStatus((current) => ({
        ...current,
        type: 'error',
        message: result?.message || 'No downloaded update is ready yet.',
      }));
    }
  }, [desktopApi]);

  useEffect(() => {
    if (!desktopApi) return undefined;

    return desktopApi.onUpdateStatus((payload) => {
      setUpdateStatus({
        type: payload?.type || 'idle',
        message: payload?.message || '',
        version: payload?.version || '',
        progress: payload?.progress || 0,
      });
    });
  }, [desktopApi]);

  function resetForm() {
    setForm(EMPTY_PROJECT);
    setEditingId(null);
  }

  function handleFormChange(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function handleSubmit(event) {
    event.preventDefault();
    const projectToEdit = editingId ? projects.find((project) => project.id === editingId) : null;
    const nextProject = buildProjectFromForm(form, projectToEdit);

    if (!nextProject.builder || !nextProject.town || !nextProject.address) {
      window.alert('Please fill in builder, town, and address.');
      return;
    }

    setProjects((prev) => {
      if (editingId) {
        return prev.map((project) => (project.id === editingId ? nextProject : project));
      }
      return [nextProject, ...prev];
    });

    resetForm();
    setActiveView('projects');
  }

  function handleEdit(project) {
    setEditingId(project.id);
    setForm({
      builder: project.builder || '',
      town: project.town || '',
      address: project.address || '',
      phase: project.phase || PHASE_OPTIONS[0],
      status: project.status || STATUS_OPTIONS[0],
      priority: project.priority || 'Medium',
      dueDate: project.dueDate || '',
      filesNeeded: project.filesNeeded || '',
      notes: project.notes || '',
      checklistInput: (project.checklist || []).map((item) => item.label).join('\n'),
      paymentStatus: project.paymentStatus || 'Waiting Deposit',
      depositNeeded: project.depositNeeded || '',
      depositReceived: project.depositReceived || '',
      finalNeeded: project.finalNeeded || '',
      finalReceived: project.finalReceived || '',
    });
    setActiveView('new');
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function handleDelete(projectId) {
    const confirmed = window.confirm('Delete this project? This cannot be undone.');
    if (!confirmed) return;
    setProjects((prev) => prev.filter((project) => project.id !== projectId));
    if (editingId === projectId) {
      resetForm();
    }
  }

  function toggleChecklist(projectId, itemId) {
    setProjects((prev) => prev.map((project) => {
      if (project.id !== projectId) return project;
      return {
        ...project,
        checklist: project.checklist.map((item) => (
          item.id === itemId ? { ...item, done: !item.done } : item
        )),
        updatedAt: new Date().toISOString(),
      };
    }));
  }

  function updatePaymentStatus(projectId, paymentStatus) {
    setProjects((prev) => prev.map((project) => (
      project.id === projectId
        ? { ...project, paymentStatus, updatedAt: new Date().toISOString() }
        : project
    )));
  }

  function handleDragStart(projectId) {
    setDraggedId(projectId);
  }

  function handleDrop(targetId) {
    if (!draggedId || draggedId === targetId) return;

    setProjects((prev) => {
      const sourceIndex = prev.findIndex((project) => project.id === draggedId);
      const targetIndex = prev.findIndex((project) => project.id === targetId);
      if (sourceIndex === -1 || targetIndex === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(sourceIndex, 1);
      next.splice(targetIndex, 0, { ...moved, updatedAt: new Date().toISOString() });
      return next;
    });

    setDraggedId(null);
  }

  const topProject = filteredProjects[0];

  return (
    <>
      <style>{`
        :root {
          color-scheme: dark;
          --bg-0: #06111f;
          --bg-1: #0c1830;
          --bg-2: rgba(18, 30, 57, 0.82);
          --bg-3: rgba(255, 255, 255, 0.06);
          --stroke: rgba(255, 255, 255, 0.08);
          --stroke-strong: rgba(255, 255, 255, 0.14);
          --text-1: #f5f8ff;
          --text-2: rgba(231, 239, 255, 0.72);
          --text-3: rgba(231, 239, 255, 0.48);
          --blue: #6aa8ff;
          --cyan: #60e7ff;
          --green: #4ce0b3;
          --amber: #ffca70;
          --red: #ff7d7d;
          --purple: #8d7dff;
          --shadow-lg: 0 20px 70px rgba(0, 0, 0, 0.38);
          --shadow-md: 0 18px 45px rgba(0, 0, 0, 0.25);
          --radius-xl: 28px;
          --radius-lg: 22px;
          --radius-md: 18px;
          --sidebar-width: 304px;
          --sidebar-collapsed: 96px;
        }

        * {
          box-sizing: border-box;
        }

        html, body, #root {
          width: 100%;
          height: 100%;
          min-width: 100%;
          min-height: 100%;
          margin: 0;
          padding: 0;
          font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        }

        body {
          overflow: hidden;
          background:
            radial-gradient(circle at top left, rgba(106, 168, 255, 0.18), transparent 28%),
            radial-gradient(circle at top right, rgba(96, 231, 255, 0.12), transparent 22%),
            radial-gradient(circle at bottom center, rgba(76, 224, 179, 0.08), transparent 24%),
            linear-gradient(180deg, #091120 0%, #07111f 100%);
          color: var(--text-1);
        }

        button, input, select, textarea {
          font: inherit;
        }

        input, select, textarea {
          color-scheme: dark;
        }

        .app-shell {
          position: relative;
          width: 100vw;
          min-width: 100vw;
          max-width: 100vw;
          height: 100dvh;
          min-height: 100dvh;
          display: grid;
          grid-template-columns: ${sidebarCollapsed ? 'var(--sidebar-collapsed)' : 'var(--sidebar-width)'} minmax(0, 1fr);
          overflow: hidden;
          background: transparent;
        }

        .backdrop-orb,
        .backdrop-orb--two,
        .backdrop-orb--three {
          position: absolute;
          border-radius: 999px;
          pointer-events: none;
          filter: blur(70px);
          opacity: 0.5;
          z-index: 0;
        }

        .backdrop-orb {
          width: 360px;
          height: 360px;
          top: -140px;
          left: 12%;
          background: rgba(106, 168, 255, 0.18);
        }

        .backdrop-orb--two {
          width: 420px;
          height: 420px;
          bottom: -160px;
          right: 14%;
          background: rgba(96, 231, 255, 0.12);
        }

        .backdrop-orb--three {
          width: 280px;
          height: 280px;
          top: 34%;
          right: 28%;
          background: rgba(141, 125, 255, 0.12);
        }

        .sidebar {
          position: relative;
          z-index: 1;
          height: 100dvh;
          border-right: 1px solid var(--stroke);
          background: linear-gradient(180deg, rgba(15, 24, 43, 0.88) 0%, rgba(10, 18, 33, 0.74) 100%);
          backdrop-filter: blur(28px);
          display: flex;
          flex-direction: column;
          padding: 26px 18px 18px;
          gap: 18px;
          transition: width 260ms ease, padding 260ms ease, background 260ms ease;
          box-shadow: inset -1px 0 0 rgba(255,255,255,0.02);
        }

        .sidebar__top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }

        .brand {
          display: flex;
          align-items: center;
          gap: 14px;
          min-width: 0;
        }

        .brand__mark {
          width: 48px;
          height: 48px;
          border-radius: 18px;
          background: linear-gradient(135deg, rgba(106, 168, 255, 0.85), rgba(96, 231, 255, 0.7));
          display: grid;
          place-items: center;
          color: #05111f;
          font-weight: 800;
          letter-spacing: 0.04em;
          box-shadow: 0 18px 40px rgba(96, 231, 255, 0.18);
          flex-shrink: 0;
        }

        .brand__text {
          min-width: 0;
          transition: opacity 180ms ease, transform 180ms ease;
        }

        .brand__eyebrow {
          font-size: 11px;
          color: var(--text-3);
          letter-spacing: 0.18em;
          text-transform: uppercase;
          margin-bottom: 4px;
        }

        .brand__title {
          font-size: 18px;
          font-weight: 700;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .icon-button {
          width: 42px;
          height: 42px;
          border-radius: 16px;
          border: 1px solid var(--stroke);
          background: rgba(255, 255, 255, 0.045);
          color: var(--text-1);
          display: grid;
          place-items: center;
          cursor: pointer;
          transition: transform 180ms ease, background 180ms ease, border-color 180ms ease;
        }

        .icon-button:hover {
          transform: translateY(-1px);
          background: rgba(255, 255, 255, 0.08);
          border-color: var(--stroke-strong);
        }

        .sidebar__panel,
        .hero-panel,
        .surface,
        .project-card,
        .stat-card,
        .form-card,
        .toolbar,
        .empty-state {
          border: 1px solid var(--stroke);
          background: var(--bg-2);
          backdrop-filter: blur(28px);
          box-shadow: var(--shadow-md);
        }

        .sidebar__panel {
          padding: 18px;
          border-radius: 24px;
        }

        .sidebar__label {
          color: var(--text-3);
          text-transform: uppercase;
          font-size: 11px;
          letter-spacing: 0.18em;
          margin-bottom: 10px;
        }

        .sidebar__panel strong {
          display: block;
          font-size: 26px;
          margin-bottom: 8px;
        }

        .sidebar__panel span {
          color: var(--text-2);
          line-height: 1.55;
        }

        .nav-list {
          display: grid;
          gap: 8px;
        }

        .nav-button {
          width: 100%;
          border: 1px solid transparent;
          background: transparent;
          color: var(--text-2);
          border-radius: 18px;
          padding: 14px 14px;
          display: flex;
          align-items: center;
          gap: 12px;
          cursor: pointer;
          transition: background 180ms ease, transform 180ms ease, border-color 180ms ease, color 180ms ease;
        }

        .nav-button:hover {
          background: rgba(255, 255, 255, 0.045);
          color: var(--text-1);
          transform: translateX(2px);
        }

        .nav-button--active {
          background: linear-gradient(135deg, rgba(106, 168, 255, 0.18), rgba(96, 231, 255, 0.08));
          border-color: rgba(106, 168, 255, 0.22);
          color: var(--text-1);
        }

        .nav-button__icon {
          width: 38px;
          height: 38px;
          border-radius: 14px;
          display: grid;
          place-items: center;
          background: rgba(255, 255, 255, 0.055);
          flex-shrink: 0;
        }

        .nav-button__meta {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          min-width: 0;
        }

        .nav-button__title {
          font-weight: 600;
        }

        .nav-button__sub {
          color: var(--text-3);
          font-size: 12px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .sidebar__spacer {
          flex: 1;
        }

        .sidebar__footer {
          padding: 16px;
          border-radius: 22px;
          background: linear-gradient(180deg, rgba(255,255,255,0.06), rgba(255,255,255,0.03));
          border: 1px solid var(--stroke);
        }

        .sidebar__footer strong {
          display: block;
          margin-bottom: 8px;
        }

        .sidebar__footer p {
          margin: 0;
          color: var(--text-2);
          line-height: 1.55;
          font-size: 13px;
        }

        .sidebar--collapsed .brand__text,
        .sidebar--collapsed .nav-button__meta,
        .sidebar--collapsed .sidebar__panel,
        .sidebar--collapsed .sidebar__footer {
          display: none;
        }

        .sidebar--collapsed .nav-button {
          justify-content: center;
          padding: 12px 0;
        }

        .sidebar--collapsed {
          align-items: center;
          padding-left: 12px;
          padding-right: 12px;
        }

        .content {
          position: relative;
          z-index: 1;
          min-width: 0;
          min-height: 0;
          height: 100dvh;
          max-height: 100dvh;
          overflow-y: auto;
          overflow-x: hidden;
          overscroll-behavior: contain;
          padding: 26px;
          scrollbar-gutter: stable;
        }

        .content__inner {
          min-height: calc(100dvh - 52px);
          display: grid;
          gap: 20px;
          align-content: start;
          padding-bottom: 24px;
        }

        .content::-webkit-scrollbar {
          width: 12px;
        }

        .content::-webkit-scrollbar-track {
          background: transparent;
        }

        .content::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.12);
          border-radius: 999px;
          border: 3px solid transparent;
          background-clip: padding-box;
        }

        .content::-webkit-scrollbar-thumb:hover {
          background: rgba(255, 255, 255, 0.2);
          border: 3px solid transparent;
          background-clip: padding-box;
        }


        .hero-panel {
          padding: 26px;
          border-radius: 30px;
          display: grid;
          grid-template-columns: minmax(0, 1.1fr) minmax(340px, 0.9fr);
          gap: 20px;
          overflow: hidden;
        }

        .hero-copy {
          min-width: 0;
        }

        .eyebrow {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 8px 12px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.055);
          border: 1px solid rgba(255, 255, 255, 0.08);
          color: var(--text-2);
          text-transform: uppercase;
          letter-spacing: 0.15em;
          font-size: 11px;
          margin-bottom: 16px;
        }

        .hero-title {
          font-size: clamp(32px, 4vw, 52px);
          line-height: 1.02;
          margin: 0 0 14px;
          letter-spacing: -0.04em;
        }

        .hero-subtitle {
          margin: 0;
          color: var(--text-2);
          max-width: 760px;
          line-height: 1.7;
          font-size: 15px;
        }

        .hero-actions {
          display: flex;
          gap: 12px;
          flex-wrap: wrap;
          margin-top: 24px;
        }

        .update-strip {
          display: flex;
          flex-wrap: wrap;
          gap: 10px;
          align-items: center;
          margin-top: 16px;
          padding: 12px;
          border-radius: 18px;
          border: 1px solid rgba(255, 255, 255, 0.08);
          background: rgba(255, 255, 255, 0.045);
        }

        .update-strip__meta {
          font-size: 12px;
          color: var(--text-2);
          line-height: 1.4;
        }

        .update-strip__meta--error {
          color: #ffd0d0;
        }

        .button,
        .button-secondary,
        .button-danger {
          border: 1px solid transparent;
          border-radius: 16px;
          padding: 13px 16px;
          cursor: pointer;
          transition: transform 180ms ease, box-shadow 180ms ease, border-color 180ms ease, background 180ms ease;
        }

        .button {
          background: linear-gradient(135deg, rgba(106, 168, 255, 0.95), rgba(96, 231, 255, 0.78));
          color: #05111f;
          font-weight: 700;
          box-shadow: 0 18px 36px rgba(96, 231, 255, 0.18);
        }

        .button:hover,
        .button-secondary:hover,
        .button-danger:hover {
          transform: translateY(-1px);
        }

        .button-secondary {
          background: rgba(255, 255, 255, 0.045);
          color: var(--text-1);
          border-color: var(--stroke);
        }

        .button-danger {
          background: rgba(255, 125, 125, 0.12);
          color: #ffd0d0;
          border-color: rgba(255, 125, 125, 0.18);
        }

        .hero-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 16px;
          align-self: stretch;
        }

        .stat-card {
          padding: 18px;
          border-radius: 24px;
          position: relative;
          overflow: hidden;
        }

        .stat-card::before {
          content: '';
          position: absolute;
          inset: auto -30px -50px auto;
          width: 120px;
          height: 120px;
          background: radial-gradient(circle, var(--glow, rgba(106,168,255,0.24)), transparent 70%);
        }

        .stat-card__head {
          display: flex;
          align-items: center;
          gap: 10px;
          margin-bottom: 14px;
        }

        .stat-card__icon {
          width: 34px;
          height: 34px;
          display: grid;
          place-items: center;
          border-radius: 12px;
          background: rgba(255,255,255,0.05);
        }

        .stat-card__label {
          color: var(--text-2);
          font-size: 13px;
        }

        .stat-card__value {
          font-size: clamp(24px, 3vw, 36px);
          font-weight: 750;
          letter-spacing: -0.03em;
          margin-bottom: 4px;
        }

        .stat-card__sub {
          color: var(--text-3);
          font-size: 13px;
        }

        .grid-2 {
          display: grid;
          grid-template-columns: minmax(0, 1.18fr) minmax(340px, 0.82fr);
          gap: 20px;
        }

        .surface {
          border-radius: 28px;
          padding: 20px;
        }

        .surface__header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 16px;
          margin-bottom: 18px;
        }

        .surface__title {
          margin: 0;
          font-size: 20px;
          letter-spacing: -0.02em;
        }

        .surface__sub {
          margin: 6px 0 0;
          color: var(--text-3);
          line-height: 1.55;
        }

        .toolbar {
          border-radius: 26px;
          padding: 16px;
          display: grid;
          grid-template-columns: minmax(0, 1.4fr) repeat(4, minmax(0, 180px));
          gap: 12px;
        }

        .input,
        .select,
        .textarea {
          width: 100%;
          border: 1px solid var(--stroke);
          background: rgba(13, 24, 46, 0.96);
          color: var(--text-1);
          border-radius: 16px;
          padding: 13px 14px;
          outline: none;
          transition: border-color 180ms ease, background 180ms ease, box-shadow 180ms ease;
        }

        .select {
          appearance: none;
          -webkit-appearance: none;
          -moz-appearance: none;
          background-image:
            linear-gradient(45deg, transparent 50%, rgba(245, 248, 255, 0.8) 50%),
            linear-gradient(135deg, rgba(245, 248, 255, 0.8) 50%, transparent 50%);
          background-position:
            calc(100% - 20px) calc(50% - 2px),
            calc(100% - 14px) calc(50% - 2px);
          background-size: 6px 6px, 6px 6px;
          background-repeat: no-repeat;
          padding-right: 36px;
        }

        .select option {
          color: #eaf1ff;
          background: #0d1730;
        }

        .input::placeholder,
        .textarea::placeholder {
          color: rgba(231, 239, 255, 0.42);
        }

        .input:focus,
        .select:focus,
        .textarea:focus {
          border-color: rgba(106, 168, 255, 0.48);
          background: rgba(15, 27, 52, 0.98);
          box-shadow: 0 0 0 4px rgba(106, 168, 255, 0.1);
        }

        .textarea {
          resize: vertical;
          min-height: 120px;
        }

        .project-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
          gap: 18px;
        }

        .project-card {
          border-radius: 28px;
          padding: 18px;
          display: grid;
          gap: 16px;
          cursor: grab;
          transition: transform 220ms ease, border-color 220ms ease, background 220ms ease, box-shadow 220ms ease;
          position: relative;
          overflow: hidden;
        }

        .project-card::before {
          content: '';
          position: absolute;
          inset: 0;
          background: linear-gradient(180deg, rgba(255,255,255,0.03), rgba(255,255,255,0));
          pointer-events: none;
        }

        .project-card:hover {
          transform: translateY(-3px);
          border-color: rgba(106, 168, 255, 0.16);
          box-shadow: var(--shadow-lg);
        }

        .project-card--dragging {
          opacity: 0.55;
          transform: scale(0.99);
        }

        .project-card__top,
        .project-card__meta,
        .project-card__footer,
        .project-card__payments {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          flex-wrap: wrap;
        }

        .project-card__title {
          margin: 0;
          font-size: 21px;
          letter-spacing: -0.03em;
        }

        .project-card__address {
          margin: 6px 0 0;
          color: var(--text-2);
        }

        .project-card__section {
          display: grid;
          gap: 10px;
        }

        .project-card__label {
          color: var(--text-3);
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.15em;
        }

        .project-card__notes {
          margin: 0;
          color: var(--text-2);
          line-height: 1.62;
          font-size: 14px;
        }

        .project-card__actions {
          display: flex;
          gap: 10px;
        }

        .pill {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          min-height: 34px;
          padding: 8px 12px;
          border-radius: 999px;
          border: 1px solid var(--stroke);
          font-size: 12px;
          white-space: nowrap;
          background: rgba(255,255,255,0.04);
          color: var(--text-2);
        }

        .pill--blue { background: rgba(106, 168, 255, 0.12); color: #dbe9ff; border-color: rgba(106, 168, 255, 0.18); }
        .pill--green { background: rgba(76, 224, 179, 0.12); color: #dffff4; border-color: rgba(76, 224, 179, 0.18); }
        .pill--amber { background: rgba(255, 202, 112, 0.12); color: #ffeed0; border-color: rgba(255, 202, 112, 0.18); }
        .pill--red { background: rgba(255, 125, 125, 0.12); color: #ffd0d0; border-color: rgba(255, 125, 125, 0.18); }
        .pill--purple { background: rgba(141, 125, 255, 0.12); color: #e5defe; border-color: rgba(141, 125, 255, 0.18); }
        .pill--neutral { background: rgba(255,255,255,0.05); color: var(--text-2); border-color: var(--stroke); }

        .progress-block {
          display: grid;
          gap: 8px;
        }

        .progress-block__top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          color: var(--text-2);
          font-size: 12px;
        }

        .progress-shell {
          width: 100%;
          height: 11px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.055);
          overflow: hidden;
          position: relative;
        }

        .progress-shell::after {
          content: '';
          position: absolute;
          inset: 0;
          border-radius: inherit;
          box-shadow: inset 0 0 0 1px rgba(255,255,255,0.03);
        }

        .progress-fill {
          height: 100%;
          border-radius: inherit;
          background: linear-gradient(90deg, rgba(106, 168, 255, 0.95), rgba(96, 231, 255, 0.95));
          transition: width 260ms ease;
        }

        .progress-shell--green .progress-fill {
          background: linear-gradient(90deg, rgba(76, 224, 179, 0.95), rgba(96, 231, 255, 0.9));
        }

        .progress-shell--amber .progress-fill {
          background: linear-gradient(90deg, rgba(255, 202, 112, 0.95), rgba(255, 145, 145, 0.8));
        }

        .checklist {
          display: grid;
          gap: 10px;
        }

        .checklist-item {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 10px 12px;
          border-radius: 16px;
          background: rgba(255,255,255,0.03);
          border: 1px solid rgba(255,255,255,0.04);
        }

        .checklist-item input {
          width: 16px;
          height: 16px;
          accent-color: #6aa8ff;
        }

        .checklist-item span {
          color: var(--text-2);
          line-height: 1.45;
        }

        .checklist-item--done span {
          color: var(--text-3);
          text-decoration: line-through;
        }

        .form-card {
          border-radius: 30px;
          padding: 22px;
          display: grid;
          gap: 18px;
        }

        .form-grid {
          display: grid;
          grid-template-columns: repeat(12, minmax(0, 1fr));
          gap: 14px;
        }

        .field {
          display: grid;
          gap: 8px;
        }

        .field label {
          color: var(--text-2);
          font-size: 13px;
          font-weight: 600;
        }

        .field--span-12 { grid-column: span 12; }
        .field--span-8 { grid-column: span 8; }
        .field--span-6 { grid-column: span 6; }
        .field--span-4 { grid-column: span 4; }
        .field--span-3 { grid-column: span 3; }

        .payment-grid {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 14px;
        }

        .mini-stat-row {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 12px;
        }

        .mini-stat {
          padding: 16px;
          border-radius: 20px;
          background: rgba(255,255,255,0.035);
          border: 1px solid rgba(255,255,255,0.05);
        }

        .mini-stat__label {
          color: var(--text-3);
          font-size: 12px;
          margin-bottom: 8px;
        }

        .mini-stat__value {
          font-weight: 700;
          font-size: 22px;
          letter-spacing: -0.03em;
        }

        .empty-state {
          border-radius: 30px;
          padding: 40px 24px;
          display: grid;
          place-items: center;
          text-align: center;
          min-height: 280px;
        }

        .empty-state h3 {
          margin: 0 0 8px;
          font-size: 26px;
        }

        .empty-state p {
          margin: 0;
          max-width: 540px;
          color: var(--text-2);
          line-height: 1.7;
        }

        @media (max-width: 1380px) {
          .hero-panel,
          .grid-2 {
            grid-template-columns: 1fr;
          }

          .toolbar {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }

        @media (max-width: 1120px) {
          .app-shell {
            grid-template-columns: 88px minmax(0, 1fr);
          }

          .sidebar {
            align-items: center;
            padding-left: 12px;
            padding-right: 12px;
          }

          .brand__text,
          .nav-button__meta,
          .sidebar__panel,
          .sidebar__footer {
            display: none;
          }

          .nav-button {
            justify-content: center;
            padding: 12px 0;
          }

          .content {
            padding: 18px;
          }
        }

        @media (max-width: 900px) {
          .toolbar,
          .payment-grid,
          .mini-stat-row {
            grid-template-columns: 1fr;
          }

          .field--span-8,
          .field--span-6,
          .field--span-4,
          .field--span-3 {
            grid-column: span 12;
          }

          .project-grid {
            grid-template-columns: 1fr;
          }
        }

        @media (max-width: 720px) {
          .app-shell {
            grid-template-columns: 1fr;
          }

          .sidebar {
            display: none;
          }

          .content {
            padding: 14px;
          }

          .hero-panel,
          .surface,
          .form-card,
          .toolbar {
            border-radius: 24px;
          }

          .hero-grid {
            grid-template-columns: 1fr;
          }
        }
      `}</style>

      <div className="app-shell">
        <div className="backdrop-orb" />
        <div className="backdrop-orb--two" />
        <div className="backdrop-orb--three" />

        <aside className={`sidebar ${sidebarCollapsed ? 'sidebar--collapsed' : ''}`}>
          <div className="sidebar__top">
            <div className="brand">
              <div className="brand__mark">SS</div>
              <div className="brand__text">
                <div className="brand__eyebrow">Internal Tracker</div>
                <div className="brand__title">Sullivan Solutions</div>
              </div>
            </div>
            <button
              className="icon-button"
              type="button"
              onClick={() => setSidebarCollapsed((prev) => !prev)}
              aria-label="Toggle sidebar"
              title="Toggle sidebar"
            >
              {sidebarCollapsed ? '→' : '←'}
            </button>
          </div>

          <div className="sidebar__panel">
            <div className="sidebar__label">Portfolio</div>
            <strong>{projects.length}</strong>
            <span>Total permit projects tracked across intake, review, approval, and payment collection.</span>
          </div>

          <nav className="nav-list">
            {[
              { key: 'dashboard', icon: '◈', title: 'Dashboard', sub: 'Operations overview' },
              { key: 'projects', icon: '▣', title: 'Projects', sub: 'Track every active job' },
              { key: 'new', icon: '+', title: editingId ? 'Edit Project' : 'New Project', sub: 'Create or update record' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                className={`nav-button ${activeView === item.key ? 'nav-button--active' : ''}`}
                onClick={() => setActiveView(item.key)}
              >
                <span className="nav-button__icon">{item.icon}</span>
                <span className="nav-button__meta">
                  <span className="nav-button__title">{item.title}</span>
                  <span className="nav-button__sub">{item.sub}</span>
                </span>
              </button>
            ))}
          </nav>

          <div className="sidebar__spacer" />

          <div className="sidebar__footer">
            <strong>Built for daily internal use</strong>
            <p>Faster permit visibility, cleaner payment follow-up, and fewer missed due dates.</p>
          </div>
        </aside>

        <main className="content">
          <div className="content__inner">
            <section className="hero-panel">
              <div className="hero-copy">
                <div className="eyebrow">Permit tracking system</div>
                <h1 className="hero-title">Production-level permit workflow tracking for pool builders.</h1>
                <p className="hero-subtitle">
                  Track every builder, town, address, phase, due date, required file, checklist item, note, and payment milestone in one polished internal dashboard.
                </p>
                <div className="hero-actions">
                  <button className="button" type="button" onClick={() => setActiveView('new')}>
                    {editingId ? 'Continue Editing' : 'Add New Project'}
                  </button>
                  <button className="button-secondary" type="button" onClick={() => setActiveView('projects')}>
                    View Project Board
                  </button>
                </div>

                <div className="update-strip">
                  <button className="button-secondary" type="button" onClick={handleExportBackup}>
                    Export Backup JSON
                  </button>
                  <button className="button-secondary" type="button" onClick={handleImportBackup}>
                    Import Backup JSON
                  </button>

                  <div className="update-strip__meta">Last saved: {formatSavedAt(lastSavedAt)}</div>

                  {appVersion ? (
                    <div className="update-strip__meta">App v{appVersion}</div>
                  ) : null}

                  {isSaving ? (
                    <div className="update-strip__meta">Saving...</div>
                  ) : null}

                  {updateStatus.message ? (
                    <div className={`update-strip__meta ${updateStatus.type === 'error' ? 'update-strip__meta--error' : ''}`}>
                      {updateStatus.message}
                    </div>
                  ) : null}

                  {saveError ? (
                    <div className="update-strip__meta update-strip__meta--error">{saveError}</div>
                  ) : null}

                  {updateStatus.type === 'downloaded' ? (
                    <button className="button" type="button" onClick={handleInstallUpdate}>
                      Restart to Install Update
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="hero-grid">
                <StatCard
                  label="Active projects"
                  value={projectMetrics.active}
                  subValue={`${projectMetrics.completed} completed total`}
                  icon="◎"
                  glow="rgba(106,168,255,0.26)"
                />
                <StatCard
                  label="Overdue"
                  value={projectMetrics.overdue}
                  subValue="Projects past due date"
                  icon="⚠"
                  glow="rgba(255,125,125,0.24)"
                />
                <StatCard
                  label="Revenue received"
                  value={toCurrency(projectMetrics.totalRevenueReceived)}
                  subValue={`of ${toCurrency(projectMetrics.totalRevenueNeeded)} tracked`}
                  icon="$"
                  glow="rgba(76,224,179,0.24)"
                />
                <StatCard
                  label="Current focus"
                  value={topProject ? topProject.builder : '—'}
                  subValue={topProject ? `${topProject.town} • ${topProject.phase}` : 'No active projects yet'}
                  icon="↗"
                  glow="rgba(141,125,255,0.22)"
                />
              </div>
            </section>

            <section className="grid-2">
              <div className="surface">
                <div className="surface__header">
                  <div>
                    <h2 className="surface__title">Live pipeline</h2>
                    <p className="surface__sub">A cleaner view of phase movement, deadline pressure, and payment momentum.</p>
                  </div>
                  <Pill tone="blue">{filteredProjects.length} visible</Pill>
                </div>
                <div className="mini-stat-row">
                  <div className="mini-stat">
                    <div className="mini-stat__label">Average project progress</div>
                    <div className="mini-stat__value">
                      {filteredProjects.length
                        ? `${Math.round(filteredProjects.reduce((sum, project) => sum + getProjectProgress(project), 0) / filteredProjects.length)}%`
                        : '0%'}
                    </div>
                  </div>
                  <div className="mini-stat">
                    <div className="mini-stat__label">Average payment progress</div>
                    <div className="mini-stat__value">
                      {filteredProjects.length
                        ? `${Math.round(filteredProjects.reduce((sum, project) => sum + getPaymentProgress(project), 0) / filteredProjects.length)}%`
                        : '0%'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="surface">
                <div className="surface__header">
                  <div>
                    <h2 className="surface__title">Priority spotlight</h2>
                    <p className="surface__sub">Surface the next job that deserves attention first.</p>
                  </div>
                </div>
                {topProject ? (
                  <div className="project-card" style={{ cursor: 'default' }}>
                    <div className="project-card__top">
                      <div>
                        <h3 className="project-card__title">{topProject.builder}</h3>
                        <p className="project-card__address">{topProject.address}, {topProject.town}</p>
                      </div>
                      <Pill tone={daysUntil(topProject.dueDate) < 0 ? 'red' : 'amber'}>{formatDueLabel(topProject.dueDate)}</Pill>
                    </div>
                    <div className="project-card__meta">
                      <Pill tone="purple">{topProject.phase}</Pill>
                      <Pill tone="blue">{topProject.status}</Pill>
                      <Pill tone={getPriorityWeight(topProject.priority) >= 3 ? 'red' : 'neutral'}>{topProject.priority}</Pill>
                    </div>
                    <ProgressBar label="Project progress" value={getProjectProgress(topProject)} tone="blue" />
                    <ProgressBar label="Payment progress" value={getPaymentProgress(topProject)} tone="green" />
                  </div>
                ) : (
                  <div className="empty-state">
                    <div>
                      <h3>No project selected</h3>
                      <p>Add your first project to populate the dashboard.</p>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {(activeView === 'dashboard' || activeView === 'projects') && (
              <>
                <section className="toolbar">
                  <input
                    className="input"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search builder, town, address, notes, files needed..."
                  />

                  <select className="select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                    <option value="All">All statuses</option>
                    {STATUS_OPTIONS.map((status) => (
                      <option key={status} value={status}>{status}</option>
                    ))}
                  </select>

                  <select className="select" value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}>
                    <option value="All">All priorities</option>
                    {PRIORITY_OPTIONS.map((priority) => (
                      <option key={priority} value={priority}>{priority}</option>
                    ))}
                  </select>

                  <select className="select" value={paymentFilter} onChange={(event) => setPaymentFilter(event.target.value)}>
                    <option value="All">All payments</option>
                    {PAYMENT_STATUS_OPTIONS.map((status) => (
                      <option key={status} value={status}>{status}</option>
                    ))}
                  </select>

                  <select className="select" value={sortBy} onChange={(event) => setSortBy(event.target.value)}>
                    {SORT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </section>

                <section className="surface">
                  <div className="surface__header">
                    <div>
                      <h2 className="surface__title">Project board</h2>
                      <p className="surface__sub">Drag to reorder. Edit inline. Keep every deadline, checklist, and payment phase visible.</p>
                    </div>
                  </div>

                  {filteredProjects.length === 0 ? (
                    <div className="empty-state">
                      <div>
                        <h3>No projects match your filters</h3>
                        <p>Try adjusting search, filters, or add a new project to get started.</p>
                      </div>
                    </div>
                  ) : (
                    <div className="project-grid">
                      {filteredProjects.map((project) => {
                        const overdue = daysUntil(project.dueDate);
                        const projectProgress = getProjectProgress(project);
                        const paymentProgress = getPaymentProgress(project);
                        const checklist = project.checklist || [];
                        const completedChecklist = checklist.filter((item) => item.done).length;

                        return (
                          <article
                            key={project.id}
                            className={`project-card ${draggedId === project.id ? 'project-card--dragging' : ''}`}
                            draggable
                            onDragStart={() => handleDragStart(project.id)}
                            onDragEnd={() => setDraggedId(null)}
                            onDragOver={(event) => event.preventDefault()}
                            onDrop={() => handleDrop(project.id)}
                          >
                            <div className="project-card__top">
                              <div>
                                <h3 className="project-card__title">{project.builder}</h3>
                                <p className="project-card__address">{project.address}, {project.town}</p>
                              </div>
                              <Pill tone={overdue !== null && overdue < 0 ? 'red' : overdue !== null && overdue <= 3 ? 'amber' : 'neutral'}>
                                {formatDueLabel(project.dueDate)}
                              </Pill>
                            </div>

                            <div className="project-card__meta">
                              <Pill tone="purple">{project.phase}</Pill>
                              <Pill tone="blue">{project.status}</Pill>
                              <Pill tone={getPriorityWeight(project.priority) >= 3 ? 'red' : project.priority === 'Medium' ? 'amber' : 'neutral'}>
                                {project.priority}
                              </Pill>
                            </div>

                            <div className="project-card__section">
                              <div className="project-card__label">Files needed</div>
                              <p className="project-card__notes">{project.filesNeeded || 'No files listed yet.'}</p>
                            </div>

                            <div className="project-card__section">
                              <div className="project-card__label">Notes</div>
                              <p className="project-card__notes">{project.notes || 'No notes added yet.'}</p>
                            </div>

                            <ProgressBar label="Project progress" value={projectProgress} tone="blue" />
                            <ProgressBar label="Payment progress" value={paymentProgress} tone="green" />

                            <div className="project-card__payments">
                              <Pill tone="green">Deposit {toCurrency(parseMoney(project.depositReceived))} / {toCurrency(parseMoney(project.depositNeeded))}</Pill>
                              <Pill tone="amber">Final {toCurrency(parseMoney(project.finalReceived))} / {toCurrency(parseMoney(project.finalNeeded))}</Pill>
                            </div>

                            <div className="project-card__section">
                              <div className="project-card__meta" style={{ justifyContent: 'space-between' }}>
                                <span className="project-card__label">Checklist</span>
                                <Pill tone="neutral">{completedChecklist}/{checklist.length || 0} done</Pill>
                              </div>
                              <div className="checklist">
                                {checklist.length ? checklist.map((item) => (
                                  <label key={item.id} className={`checklist-item ${item.done ? 'checklist-item--done' : ''}`}>
                                    <input
                                      type="checkbox"
                                      checked={item.done}
                                      onChange={() => toggleChecklist(project.id, item.id)}
                                    />
                                    <span>{item.label}</span>
                                  </label>
                                )) : (
                                  <div className="checklist-item"><span>No checklist items yet.</span></div>
                                )}
                              </div>
                            </div>

                            <div className="project-card__footer">
                              <select
                                className="select"
                                value={project.paymentStatus}
                                onChange={(event) => updatePaymentStatus(project.id, event.target.value)}
                                style={{ maxWidth: 260 }}
                              >
                                {PAYMENT_STATUS_OPTIONS.map((status) => (
                                  <option key={status} value={status}>{status}</option>
                                ))}
                              </select>

                              <div className="project-card__actions">
                                <button className="button-secondary" type="button" onClick={() => handleEdit(project)}>
                                  Edit
                                </button>
                                <button className="button-danger" type="button" onClick={() => handleDelete(project.id)}>
                                  Delete
                                </button>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              </>
            )}

            {(activeView === 'dashboard' || activeView === 'new') && (
              <section ref={formRef} className="form-card">
                <div className="surface__header" style={{ marginBottom: 0 }}>
                  <div>
                    <h2 className="surface__title">{editingId ? 'Edit project' : 'Add project'}</h2>
                    <p className="surface__sub">Full record creation with payment tracking, checklist setup, notes, and due dates.</p>
                  </div>
                  {editingId ? (
                    <button className="button-secondary" type="button" onClick={resetForm}>
                      Cancel Edit
                    </button>
                  ) : null}
                </div>

                <form onSubmit={handleSubmit} className="form-grid">
                  <div className="field field--span-4">
                    <label>Builder</label>
                    <input className="input" value={form.builder} onChange={(e) => handleFormChange('builder', e.target.value)} placeholder="Builder name" />
                  </div>

                  <div className="field field--span-4">
                    <label>Town</label>
                    <input className="input" value={form.town} onChange={(e) => handleFormChange('town', e.target.value)} placeholder="Town" />
                  </div>

                  <div className="field field--span-4">
                    <label>Address</label>
                    <input className="input" value={form.address} onChange={(e) => handleFormChange('address', e.target.value)} placeholder="Project address" />
                  </div>

                  <div className="field field--span-3">
                    <label>Phase</label>
                    <select className="select" value={form.phase} onChange={(e) => handleFormChange('phase', e.target.value)}>
                      {PHASE_OPTIONS.map((phase) => (
                        <option key={phase} value={phase}>{phase}</option>
                      ))}
                    </select>
                  </div>

                  <div className="field field--span-3">
                    <label>Status</label>
                    <select className="select" value={form.status} onChange={(e) => handleFormChange('status', e.target.value)}>
                      {STATUS_OPTIONS.map((status) => (
                        <option key={status} value={status}>{status}</option>
                      ))}
                    </select>
                  </div>

                  <div className="field field--span-3">
                    <label>Priority</label>
                    <select className="select" value={form.priority} onChange={(e) => handleFormChange('priority', e.target.value)}>
                      {PRIORITY_OPTIONS.map((priority) => (
                        <option key={priority} value={priority}>{priority}</option>
                      ))}
                    </select>
                  </div>

                  <div className="field field--span-3">
                    <label>Due date</label>
                    <input className="input" type="date" value={form.dueDate} onChange={(e) => handleFormChange('dueDate', e.target.value)} />
                  </div>

                  <div className="field field--span-12">
                    <label>Files needed</label>
                    <textarea className="textarea" value={form.filesNeeded} onChange={(e) => handleFormChange('filesNeeded', e.target.value)} placeholder="List files, plan sheets, surveys, approvals, or specs needed..." />
                  </div>

                  <div className="field field--span-6">
                    <label>Notes</label>
                    <textarea className="textarea" value={form.notes} onChange={(e) => handleFormChange('notes', e.target.value)} placeholder="Internal notes, builder requests, revisions, follow-up details..." />
                  </div>

                  <div className="field field--span-6">
                    <label>Checklist (one item per line)</label>
                    <textarea className="textarea" value={form.checklistInput} onChange={(e) => handleFormChange('checklistInput', e.target.value)} placeholder={`Collect plot plan\nConfirm setbacks\nPrepare permit packet`} />
                  </div>

                  <div className="field field--span-12">
                    <label>Payment status</label>
                    <select className="select" value={form.paymentStatus} onChange={(e) => handleFormChange('paymentStatus', e.target.value)}>
                      {PAYMENT_STATUS_OPTIONS.map((status) => (
                        <option key={status} value={status}>{status}</option>
                      ))}
                    </select>
                  </div>

                  <div className="field field--span-12">
                    <div className="payment-grid">
                      <div className="field">
                        <label>Deposit amount needed</label>
                        <input className="input" inputMode="decimal" value={form.depositNeeded} onChange={(e) => handleFormChange('depositNeeded', e.target.value)} placeholder="0" />
                      </div>
                      <div className="field">
                        <label>Deposit amount received</label>
                        <input className="input" inputMode="decimal" value={form.depositReceived} onChange={(e) => handleFormChange('depositReceived', e.target.value)} placeholder="0" />
                      </div>
                      <div className="field">
                        <label>Final amount needed</label>
                        <input className="input" inputMode="decimal" value={form.finalNeeded} onChange={(e) => handleFormChange('finalNeeded', e.target.value)} placeholder="0" />
                      </div>
                      <div className="field">
                        <label>Final amount received</label>
                        <input className="input" inputMode="decimal" value={form.finalReceived} onChange={(e) => handleFormChange('finalReceived', e.target.value)} placeholder="0" />
                      </div>
                    </div>
                  </div>

                  <div className="field field--span-12" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                    <button className="button" type="submit">
                      {editingId ? 'Save Project Changes' : 'Create Project'}
                    </button>
                    <button className="button-secondary" type="button" onClick={resetForm}>
                      Reset Form
                    </button>
                  </div>
                </form>
              </section>
            )}
          </div>
        </main>
      </div>
    </>
  );
}
