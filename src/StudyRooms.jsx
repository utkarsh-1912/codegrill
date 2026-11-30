import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@utkristi/ui';
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Boxes,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FileCode2,
  Lightbulb,
  Maximize2,
  MessageSquare,
  Minimize2,
  Network,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Shuffle,
  Trash2,
  X,
} from 'lucide-react';
import {
  ROOM_FORMATS,
  ROOM_PROMPTS,
  ROOM_ROLES,
  RUBRIC_DIMENSIONS,
  buildRoomDebriefMarkdown,
  buildRoomNotesTemplate,
  buildRoomShareUrl,
  createDefaultRoomState,
  defaultPromptTitle,
  getRoomFormat,
  isLegacyOrDefaultNotes,
  isValidRoomId,
  newRoomId,
  parseRoomInput,
  pauseTimer,
  readRoomProfile,
  readRoomState,
  readSavedRooms,
  removeSavedRoom,
  resetTimer,
  roomEditor,
  roomsDirectory,
  settleTimer,
  startTimer,
  timerRemaining,
  upsertSavedRoom,
  writeRoomProfile,
  writeRoomState,
} from './rooms.mjs';
import { resourcesFor } from './catalog.mjs';
import { RichTextInterpreter } from './RichTextInterpreter.jsx';
import { Mascot } from './Mascot.jsx';
import { LanguageIcon } from './LanguageIcon.jsx';
import { getMessages } from './i18n.mjs';
import './studyRooms.css';

// Study rooms: timed mock-interview workspaces (format, exercise, notes, stages, scorecard).
// A room lives in this browser (localStorage) and stays in step across its open tabs; to code and
// talk together live, a room opens in Utkristi Colabs with its question already imported.

const directory = roomsDirectory(import.meta.env.VITE_COLLAB_ROOMS_URL || undefined);
const FORMAT_ICONS = { dsa: Code2, hld: Network, lld: Boxes, behavioral: MessageSquare };
const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
const TIMER_PRESETS = [15, 30, 45, 60];

function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function formatRelativeTime(ts) {
  if (!ts) return '';
  const min = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  return hr < 24 ? `${hr}h ago` : `${Math.round(hr / 24)}d ago`;
}

const problemTitle = (p, locale, fallback) => (p ? p.translations?.[locale]?.title || p.translations?.[fallback]?.title || p.slug : '');
const problemNumber = (p) => (p ? String(p.display_id || (p.leetcode_id != null ? `#${p.leetcode_id}` : '')) : '');

// Re-renders every half second while `active` (a running timer).
function useNow(active) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [active]);
  return active ? now : Date.now();
}

// Sticky parts sit under the app's sticky header, whose height changes with the width: keep
// --sr-header (and --sr-topbar, the room's own bar) on the section in step with them.
function useStickyOffsets(sectionRef, topbarRef) {
  useEffect(() => {
    const section = sectionRef.current;
    if (!section || typeof ResizeObserver === 'undefined') return undefined;
    const header = document.querySelector('.app-header');
    const measure = () => {
      const h = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().height : 0;
      section.style.setProperty('--sr-header', `${Math.round(h)}px`);
      if (topbarRef?.current) section.style.setProperty('--sr-topbar', `${Math.round(topbarRef.current.getBoundingClientRect().height)}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (header) ro.observe(header);
    if (topbarRef?.current) ro.observe(topbarRef.current);
    return () => ro.disconnect();
  }, [sectionRef, topbarRef]);
}

function useCopied() {
  const [copied, setCopied] = useState('');
  const copy = async (key, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => setCopied((c) => (c === key ? '' : c)), 1600);
    } catch {
      // Clipboard blocked: nothing to show
    }
  };
  return [copied, copy];
}

function DifficultyTag({ level, label }) {
  if (!level) return null;
  return <span className={`sr-diff sr-diff--${String(level).toLowerCase()}`}>{label || level}</span>;
}

// --- Exercise pickers ------------------------------------------------------------------------

function ProblemPicker({ problems, value, onChange, locale, defaultLocale, topicOf, t, autoFocus = false }) {
  const [query, setQuery] = useState('');
  const [level, setLevel] = useState('');
  const LIMIT = 60;
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return problems.filter((p) => (!level || p.difficulty === level) && (!q || [
      problemTitle(p, locale, defaultLocale), p.slug, problemNumber(p), String(p.leetcode_id ?? ''),
    ].some((s) => String(s).toLowerCase().includes(q))));
  }, [problems, query, level, locale, defaultLocale]);
  const selected = problems.find((p) => p.slug === value) || null;
  const pickRandom = () => {
    const pool = matches.length ? matches : problems;
    if (pool.length) onChange(pool[Math.floor(Math.random() * pool.length)].slug);
  };

  return (
    <div className="sr-picker">
      <div className="sr-picker-bar">
        <label className="sr-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${problems.length} problems by title or number`}
            aria-label="Search problems"
            autoFocus={autoFocus}
          />
        </label>
        <div className="sr-chips" role="group" aria-label="Difficulty">
          {['', ...DIFFICULTIES].map((d) => (
            <button key={d || 'all'} type="button" className={level === d ? 'is-on' : ''} aria-pressed={level === d} onClick={() => setLevel(d)}>
              {d ? (t.sheets?.[d.toLowerCase()] || d) : 'All'}
            </button>
          ))}
        </div>
        <button type="button" className="sr-ghost-btn" onClick={pickRandom} title="Pick a random problem from these results">
          <Shuffle size={14} aria-hidden="true" /> {t.studio?.rooms?.random || 'Random'}
        </button>
      </div>
      <ul className="sr-picker-list" role="listbox" aria-label="Problems">
        <li>
          <button type="button" role="option" aria-selected={!value} className={!value ? 'is-on' : ''} onClick={() => onChange('')}>
            <span className="sr-picker-title sr-muted">{t.studio?.rooms?.noProblemAttached || 'No problem (open session)'}</span>
          </button>
        </li>
        {matches.slice(0, LIMIT).map((p) => (
          <li key={p.slug}>
            <button type="button" role="option" aria-selected={value === p.slug} className={value === p.slug ? 'is-on' : ''} onClick={() => onChange(p.slug)}>
              <span className="sr-picker-num">{problemNumber(p)}</span>
              <span className="sr-picker-title">{problemTitle(p, locale, defaultLocale)}</span>
              <span className="sr-picker-topic">{topicOf(p.category_id)}</span>
              <DifficultyTag level={p.difficulty} label={t.sheets?.[p.difficulty?.toLowerCase()]} />
              {value === p.slug && <Check size={14} aria-hidden="true" className="sr-picker-check" />}
            </button>
          </li>
        ))}
        {!matches.length && <li className="sr-picker-empty">No problems match “{query}”.</li>}
        {matches.length > LIMIT && <li className="sr-picker-empty">{matches.length - LIMIT} more: refine the search.</li>}
      </ul>
      {selected && (
        <p className="sr-picker-selected">
          Selected: <b>{problemNumber(selected)} {problemTitle(selected, locale, defaultLocale)}</b> · {topicOf(selected.category_id)}
        </p>
      )}
    </div>
  );
}

function PromptPicker({ mode, value, onChange }) {
  const prompts = ROOM_PROMPTS[mode] || [];
  const isCustom = value && !prompts.some((p) => p.title === value);
  return (
    <div className="sr-prompts">
      <div className="sr-prompt-grid" role="radiogroup" aria-label="Prompt">
        {prompts.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={value === p.title} className={`sr-prompt ${value === p.title ? 'is-on' : ''}`} onClick={() => onChange(p.title)}>
            <strong>{p.title}</strong>
            <small>{p.tag}</small>
          </button>
        ))}
      </div>
      <label className="sr-field">
        <span>Or your own prompt</span>
        <input type="text" value={isCustom ? value : ''} maxLength={120} placeholder="e.g. Design a ride-sharing dispatch service" onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  );
}

function RoleSwitch({ value, onChange, t, compact = false }) {
  return (
    <div className={`sr-seg ${compact ? 'is-compact' : ''}`} role="radiogroup" aria-label={t.studio?.rooms?.role || 'Role'}>
      {ROOM_ROLES.map((r) => (
        <button key={r.id} type="button" role="radio" aria-checked={value === r.id} className={value === r.id ? 'is-on' : ''} onClick={() => onChange(r.id)}>
          {t.studio?.rooms?.roles?.[r.id] || r.label}
        </button>
      ))}
    </div>
  );
}

// --- The component -----------------------------------------------------------------------------

export function StudyRooms({
  title,
  locale,
  defaultLocale = 'en',
  problems = [],
  categories = [],
  languages = {},
  activeRoomId = '',
  activeMode = '',
  sharedProblem = '',
  onNavigate,
  onOpenProblem,
  onOpenViewer,
  children,
}) {
  const t = getMessages(locale);
  const R = t.studio?.rooms || {};
  const validActiveRoom = isValidRoomId(activeRoomId) ? activeRoomId.trim() : '';
  const topicOf = (categoryId) => {
    const cat = categories.find((c) => c.id === categoryId);
    return cat ? cat.labels?.[locale] || cat.labels?.[defaultLocale] || cat.id : '';
  };
  const titleOf = (p) => problemTitle(p, locale, defaultLocale);
  const notesFor = (mode, prob, promptTitle) => buildRoomNotesTemplate(mode, {
    problem: prob, problemTitle: titleOf(prob), promptTitle, topicLabel: prob ? topicOf(prob.category_id) : '',
  });

  const [profile, setProfile] = useState(readRoomProfile);
  const [savedRooms, setSavedRooms] = useState(readSavedRooms);
  const [copied, copy] = useCopied();
  const updateProfile = (patch) => setProfile((prev) => {
    const next = { ...prev, ...patch };
    writeRoomProfile(next);
    return next;
  });

  // A new or different room starts at the top of the page.
  useEffect(() => { window.scrollTo(0, 0); }, [validActiveRoom]);

  const shareUrl = (roomId, mode, problem) => buildRoomShareUrl(window.location.origin, { roomId, mode, problem });
  const openRoom = (roomId, mode, problem) => {
    const params = new URLSearchParams({ room: roomId });
    if (mode) params.set('mode', mode);
    if (problem) params.set('problem', problem);
    onNavigate?.(`/rooms?${params}`);
  };

  if (validActiveRoom) {
    return (
      <ActiveRoom
        key={`${validActiveRoom}:${activeMode}:${sharedProblem}`}
        roomId={validActiveRoom}
        {...{ activeMode, sharedProblem, problems, languages, locale, defaultLocale, t, R, profile, updateProfile, topicOf, titleOf, notesFor, copied, copy, shareUrl, onNavigate, onOpenProblem, onOpenViewer, setSavedRooms }}
      />
    );
  }
  return (
    <Lobby
      {...{ title, problems, locale, defaultLocale, t, R, profile, updateProfile, topicOf, titleOf, notesFor, savedRooms, setSavedRooms, copied, copy, shareUrl, openRoom, sharedProblem, activeMode, children }}
    />
  );
}

// --- Lobby -------------------------------------------------------------------------------------

function Lobby({ title, problems, locale, defaultLocale, t, R, profile, updateProfile, topicOf, titleOf, notesFor, savedRooms, setSavedRooms, copied, copy, shareUrl, openRoom, sharedProblem, activeMode, children }) {
  const [mode, setMode] = useState(() => (ROOM_FORMATS.some((f) => f.id === activeMode) ? activeMode : 'dsa'));
  const [slug, setSlug] = useState(sharedProblem || '');
  const [prompt, setPrompt] = useState(() => defaultPromptTitle(mode));
  const [invite, setInvite] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { if (sharedProblem) { setSlug(sharedProblem); setMode('dsa'); } }, [sharedProblem]);

  const chooseMode = (id) => {
    setMode(id);
    if (id !== 'dsa' && !(ROOM_PROMPTS[id] || []).some((p) => p.title === prompt)) setPrompt(defaultPromptTitle(id));
  };

  function create(inColabs = false) {
    const id = newRoomId();
    const fmt = getRoomFormat(mode);
    const prob = fmt.id === 'dsa' ? problems.find((p) => p.slug === slug) || null : null;
    const promptTitle = fmt.id === 'dsa' ? titleOf(prob) : (prompt.trim() || defaultPromptTitle(fmt.id));
    const initial = { ...createDefaultRoomState(fmt.id, { problem: prob, problemTitle: titleOf(prob), promptTitle, topicLabel: prob ? topicOf(prob.category_id) : '' }) };
    initial.notes = notesFor(fmt.id, prob, promptTitle);
    writeRoomState(id, initial);
    setSavedRooms(upsertSavedRoom({ roomId: id, mode: fmt.id, title: promptTitle || fmt.label, problemSlug: prob?.slug || '' }));
    if (inColabs && directory) {
      const url = roomEditor(id, directory, { question: prob?.slug });
      if (url) window.open(url.href, '_blank', 'noopener,noreferrer');
    }
    openRoom(id, fmt.id, prob?.slug);
  }

  function join(e) {
    e.preventDefault();
    const parsed = parseRoomInput(invite, directory);
    if (!parsed) { setError(t.rooms.invalidInvite); return; }
    setError('');
    setInvite('');
    openRoom(parsed.roomId, parsed.mode, parsed.problem);
  }

  const remove = (item) => {
    if (!window.confirm(`Remove “${item.title || item.roomId}”? Its notes, timer and scorecard are deleted from this browser.`)) return;
    setSavedRooms(removeSavedRoom(item.roomId));
  };

  const selectedFmt = getRoomFormat(mode);
  const sectionRef = useRef(null);
  useStickyOffsets(sectionRef, null);
  return (
    <section ref={sectionRef} className="page-section sr sr-lobby">
      <header className="sr-lobby-head">
        <div>
          <h1 lang={locale}>{title}<span className="sr-dot">.</span></h1>
          <p>
            Run a timed mock interview: pick a format and an exercise, keep notes, tick off the stages and score it.
            Rooms are saved in this browser.{directory ? ' Open one in Utkristi Colabs to code and talk together live.' : ''}
          </p>
        </div>
      </header>

      <div className="sr-lobby-grid">
        <div className="sr-card sr-new">
          <div className="sr-card-head">
            <h2>{t.rooms.startTitle}</h2>
            <span className="sr-muted">{selectedFmt.minutes} min · {selectedFmt.stages.length} stages</span>
          </div>

          <fieldset className="sr-step">
            <legend>Format</legend>
            <div className="sr-formats" role="radiogroup" aria-label="Format">
              {ROOM_FORMATS.map((f) => {
                const Icon = FORMAT_ICONS[f.id] || Code2;
                return (
                  <button key={f.id} type="button" role="radio" aria-checked={mode === f.id} className={`sr-format ${mode === f.id ? 'is-on' : ''}`} onClick={() => chooseMode(f.id)}>
                    <span className="sr-format-top"><Icon size={16} aria-hidden="true" /><strong>{R.formats?.[f.id] || f.label}</strong><em>{f.minutes}m</em></span>
                    <small>{f.description}</small>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="sr-step">
            <legend>{mode === 'dsa' ? 'Problem' : 'Prompt'}</legend>
            {children && mode === 'dsa' && <div className="sr-shared">{children}</div>}
            {mode === 'dsa'
              ? <ProblemPicker {...{ problems, value: slug, onChange: setSlug, locale, defaultLocale, topicOf, t }} />
              : <PromptPicker mode={mode} value={prompt} onChange={setPrompt} />}
          </fieldset>

          <fieldset className="sr-step">
            <legend>You</legend>
            <div className="sr-you">
              <label className="sr-field">
                <span>{R.displayName || 'Display name'}</span>
                <input type="text" value={profile.name} maxLength={32} placeholder="e.g. Alex" onChange={(e) => updateProfile({ name: e.target.value })} />
              </label>
              <div className="sr-field">
                <span>{R.role || 'Role'}</span>
                <RoleSwitch value={profile.role} onChange={(role) => updateProfile({ role })} t={t} />
              </div>
            </div>
          </fieldset>

          <div className="sr-actions">
            <Button variant="solid" onClick={() => create(false)}><Plus size={15} aria-hidden="true" /> {t.rooms.createRoom}</Button>
            {directory && (
              <Button variant="outlined" onClick={() => create(true)} title="Creates the room here and opens it in Utkristi Colabs with the problem imported">
                Create and open in Colabs <ArrowUpRight size={15} aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>

        <div className="sr-side-col">
          <form className="sr-card sr-join" onSubmit={join}>
            <h2>{t.rooms.joinTitle}</h2>
            <p className="sr-muted">{t.rooms.joinDesc}</p>
            <div className="sr-join-row">
              <input
                type="text"
                value={invite}
                required
                placeholder={t.rooms.placeholder}
                aria-label={t.rooms.placeholder}
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'sr-join-error' : undefined}
                onChange={(e) => { setInvite(e.target.value); setError(''); }}
              />
              <Button variant="solid" type="submit">{t.rooms.joinBtn}</Button>
            </div>
            {error && <p id="sr-join-error" className="sr-error" role="alert">{error}</p>}
          </form>

          <div className="sr-card sr-recent">
            <div className="sr-card-head">
              <h2>{R.recentSessions || 'Your rooms'}</h2>
              {savedRooms.length > 0 && <span className="sr-count">{savedRooms.length}</span>}
            </div>
            {savedRooms.length === 0 ? (
              <div className="sr-empty">
                <Mascot mood="idle" size={72} label={R.recentSessions || 'Your rooms'} />
                <p>{R.recentEmpty || 'Rooms you create or join appear here.'}</p>
              </div>
            ) : (
              <ul className="sr-room-list">
                {savedRooms.map((item) => {
                  const fmt = getRoomFormat(item.mode);
                  const st = readRoomState(item.roomId, item.mode);
                  const done = st.checklist.filter(Boolean).length;
                  const colabs = directory ? roomEditor(item.roomId, directory, { question: item.problemSlug }) : null;
                  return (
                    <li key={item.roomId}>
                      <button type="button" className="sr-room-open" onClick={() => openRoom(item.roomId, item.mode, item.problemSlug)}>
                        <span className={`sr-badge sr-badge--${fmt.id}`}>{fmt.short}</span>
                        <span className="sr-room-copy">
                          <strong>{item.title || fmt.label}</strong>
                          <small>#{item.roomId} · {formatRelativeTime(st.updatedAt || item.updatedAt)} · {done}/{fmt.stages.length} stages{st.timerRunning ? ' · timer running' : ''}</small>
                        </span>
                        <span className="sr-room-bar" aria-hidden="true"><span style={{ width: `${Math.round((done / Math.max(1, fmt.stages.length)) * 100)}%` }} /></span>
                      </button>
                      <span className="sr-room-actions">
                        <button type="button" className="sr-icon" aria-label="Copy room link" title="Copy room link" onClick={() => copy(item.roomId, shareUrl(item.roomId, item.mode, item.problemSlug))}>
                          {copied === item.roomId ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                        </button>
                        {colabs && (
                          <a className="sr-icon" href={colabs.href} target="_blank" rel="noopener noreferrer" aria-label="Open in Colabs" title="Open in Colabs">
                            <ArrowUpRight size={14} aria-hidden="true" />
                          </a>
                        )}
                        <button type="button" className="sr-icon sr-icon--danger" aria-label="Remove room" title="Remove room" onClick={() => remove(item)}>
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

// --- Active room -------------------------------------------------------------------------------

function ActiveRoom({ roomId, activeMode, sharedProblem, problems, languages, locale, defaultLocale, t, R, profile, updateProfile, topicOf, titleOf, notesFor, copied, copy, shareUrl, onNavigate, onOpenProblem, onOpenViewer, setSavedRooms }) {
  const [room, setRoom] = useState(() => loadRoom());
  const [peers, setPeers] = useState(0); // other tabs of this room in this browser
  const [notesView, setNotesView] = useState('preview'); // 'write' | 'preview'
  const [hintStep, setHintStep] = useState(0); // 0 none, 1 pattern, 2 complexity, 3 solutions
  const [changing, setChanging] = useState(false);
  const [focus, setFocus] = useState(false);
  const textareaRef = useRef(null);
  const channelRef = useRef(null);
  const sectionRef = useRef(null);
  const topbarRef = useRef(null);
  useStickyOffsets(sectionRef, topbarRef);
  const tabId = useRef(`tab-${Math.random().toString(36).slice(2, 9)}`).current;
  const now = useNow(room.timerRunning);
  const left = timerRemaining(room, now);

  // The room as saved, with what the link asks for (format, problem) applied.
  function loadRoom() {
    const wantMode = ROOM_FORMATS.some((f) => f.id === activeMode) ? activeMode : (sharedProblem ? 'dsa' : '');
    let st = readRoomState(roomId, wantMode || 'dsa', { problemSlug: sharedProblem });
    if (wantMode && st.mode !== wantMode) st = switchFormat(st, wantMode);
    if (sharedProblem && st.problemSlug !== sharedProblem) {
      const prob = problems.find((p) => p.slug === sharedProblem);
      if (prob) st = withProblem(st, prob);
    }
    const prob = problems.find((p) => p.slug === st.problemSlug) || null;
    if (prob && !st.promptTitle) st = { ...st, promptTitle: titleOf(prob) };
    if (isLegacyOrDefaultNotes(st.notes)) st = { ...st, notes: notesFor(st.mode, prob, st.promptTitle) };
    return settleTimer(st);
  }

  function switchFormat(prev, modeId) {
    const fmt = getRoomFormat(modeId);
    const keepNotes = !isLegacyOrDefaultNotes(prev.notes);
    const slug = fmt.id === 'dsa' ? prev.problemSlug : '';
    const prob = slug ? problems.find((p) => p.slug === slug) || null : null;
    const promptTitle = fmt.id === 'dsa' ? titleOf(prob) : defaultPromptTitle(fmt.id);
    return resetTimer({
      ...prev, mode: fmt.id, problemSlug: slug, promptTitle,
      notes: keepNotes ? prev.notes : notesFor(fmt.id, prob, promptTitle),
      checklist: fmt.stages.map(() => false),
    }, fmt.minutes * 60);
  }
  function withProblem(prev, prob) {
    const promptTitle = titleOf(prob);
    return { ...prev, mode: 'dsa', problemSlug: prob.slug, promptTitle, notes: isLegacyOrDefaultNotes(prev.notes) ? notesFor('dsa', prob, promptTitle) : prev.notes };
  }
  function withPrompt(prev, promptTitle) {
    return { ...prev, problemSlug: '', promptTitle, notes: isLegacyOrDefaultNotes(prev.notes) ? notesFor(prev.mode, null, promptTitle) : prev.notes };
  }

  // Save, and tell this room's other tabs.
  function update(updater) {
    setRoom((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
      writeRoomState(roomId, next);
      try { channelRef.current?.postMessage({ type: 'state', tabId, state: next }); } catch { /* channel closed */ }
      return next;
    });
  }

  const fmt = getRoomFormat(room.mode);
  const problem = useMemo(() => problems.find((p) => p.slug === room.problemSlug) || null, [problems, room.problemSlug]);
  const exerciseTitle = problem ? titleOf(problem) : room.promptTitle || fmt.label;
  const isCandidate = profile.role === 'candidate';

  // Saved on load and when the exercise changes, so the lobby lists it.
  useEffect(() => {
    writeRoomState(roomId, room);
    setSavedRooms(upsertSavedRoom({ roomId, mode: room.mode, title: exerciseTitle, problemSlug: room.problemSlug }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, room.mode, room.problemSlug, room.promptTitle]);

  // Other tabs of this room in this browser: same state, and a count.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return undefined;
    const channel = new BroadcastChannel(`codegrill-room:${roomId}`);
    channelRef.current = channel;
    const seen = new Map();
    const say = (type) => { try { channel.postMessage({ type, tabId, ts: Date.now() }); } catch { /* closed */ } };
    const count = () => { const cutoff = Date.now() - 12000; for (const [k, v] of seen) if (v < cutoff) seen.delete(k); setPeers(seen.size); };
    channel.onmessage = ({ data: msg }) => {
      if (!msg || msg.tabId === tabId) return;
      if (msg.type === 'hello' || msg.type === 'beat') { seen.set(msg.tabId, Date.now()); count(); if (msg.type === 'hello') say('beat'); }
      else if (msg.type === 'bye') { seen.delete(msg.tabId); count(); }
      else if (msg.type === 'state' && msg.state) { setRoom(msg.state); }
    };
    say('hello');
    const beat = window.setInterval(() => { say('beat'); count(); }, 4500);
    return () => { say('bye'); window.clearInterval(beat); channel.close(); channelRef.current = null; };
  }, [roomId, tabId]);

  // The timer stops by itself at zero.
  useEffect(() => {
    if (room.timerRunning && left === 0) update((prev) => settleTimer(prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.timerRunning, left]);

  const toggleTimer = () => update((prev) => (prev.timerRunning ? pauseTimer(prev) : startTimer(prev)));
  const done = room.checklist.filter(Boolean).length;
  const stagePct = Math.round((done / Math.max(1, fmt.stages.length)) * 100);
  const timePct = Math.round((left / Math.max(1, room.timerDurationSec)) * 100);
  const timeState = left === 0 ? 'is-over' : left <= 300 ? 'is-low' : '';
  const colabs = directory ? roomEditor(roomId, directory, { question: room.problemSlug }) : null;

  const rated = RUBRIC_DIMENSIONS.map((d) => Number(room.scores?.[d.id]) || 0).filter(Boolean);
  const avg = rated.length ? (rated.reduce((a, b) => a + b, 0) / rated.length).toFixed(1) : null;
  const signal = !avg ? 'Rate each area to see a signal' : avg >= 3.5 ? 'Strong hire' : avg >= 2.75 ? 'Hire' : avg >= 2 ? 'Lean: needs polish' : 'Practice again';

  async function debrief(download) {
    const md = buildRoomDebriefMarkdown({
      roomId, mode: room.mode, exerciseTitle, role: profile.role,
      participants: [profile.name || 'You'],
      elapsedMin: Math.max(0, Math.round((room.timerDurationSec - left) / 60)),
      checklist: room.checklist, scores: room.scores, notes: room.notes,
    });
    if (!download) { copy('debrief', md); return; }
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `codegrill-room-${roomId}-debrief.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function insertSnippet(before, placeholder = '', after = '') {
    const el = textareaRef.current;
    const text = room.notes || '';
    const start = el ? el.selectionStart : text.length;
    const end = el ? el.selectionEnd : text.length;
    const picked = text.slice(start, end) || placeholder;
    const prefix = start > 0 && text[start - 1] !== '\n' ? `\n\n${before}` : before;
    update({ notes: `${text.slice(0, start)}${prefix}${picked}${after}${text.slice(end)}` });
    window.setTimeout(() => {
      if (!textareaRef.current) return;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(start + prefix.length, start + prefix.length + picked.length);
    }, 0);
  }

  const words = (room.notes || '').trim() ? room.notes.trim().split(/\s+/).length : 0;

  return (
    <section ref={sectionRef} className={`page-section sr sr-room ${focus ? 'is-focus' : ''}`}>
      {/* Top bar: where you are, the clock, and the ways out */}
      <div ref={topbarRef} className="sr-topbar">
        <div className="sr-topbar-main">
          <button type="button" className="sr-back" onClick={() => onNavigate?.('/rooms')}>
            <ArrowLeft size={15} aria-hidden="true" /> {R.lobby || 'Rooms'}
          </button>
          <div className="sr-title-block">
            <span className="sr-eyebrow">
              <span className={`sr-badge sr-badge--${fmt.id}`}>{fmt.short}</span>
              <span>#{roomId}</span>
              {peers > 0 && <span title="Other tabs of this room in this browser stay in step">· open in {peers + 1} tabs</span>}
            </span>
            <h1 className="sr-room-title">
              {exerciseTitle}
              {problem && <DifficultyTag level={problem.difficulty} label={t.sheets?.[problem.difficulty?.toLowerCase()]} />}
            </h1>
          </div>
        </div>
        <div className="sr-topbar-tools">
          <button type="button" className={`sr-clock ${timeState}`} onClick={toggleTimer} aria-label={room.timerRunning ? 'Pause timer' : 'Start timer'} title={room.timerRunning ? 'Pause' : 'Start'}>
            {room.timerRunning ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
            <span>{formatClock(left)}</span>
          </button>
          <button type="button" className="sr-ghost-btn" onClick={() => setChanging((v) => !v)} aria-expanded={changing}>
            {changing ? <X size={14} aria-hidden="true" /> : <Shuffle size={14} aria-hidden="true" />} {changing ? (R.done || 'Done') : 'Change exercise'}
          </button>
          <button
            type="button"
            className="sr-ghost-btn"
            onClick={() => copy('room', shareUrl(roomId, room.mode, room.problemSlug))}
            title="Opens this room's format and exercise. Notes stay in each person's browser."
          >
            {copied === 'room' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied === 'room' ? (R.copied || 'Copied') : 'Copy link'}
          </button>
          {colabs && (
            <Button variant="solid" size="sm" href={colabs.href} target="_blank" rel="noopener noreferrer">
              Open in Colabs <ArrowUpRight size={14} aria-hidden="true" />
            </Button>
          )}
          <button type="button" className="sr-icon" onClick={() => setFocus((v) => !v)} aria-pressed={focus} aria-label={focus ? 'Show the side panel' : 'Focus on notes'} title={focus ? 'Show the side panel' : 'Focus on notes'}>
            {focus ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
          </button>
        </div>
      </div>

      {changing && (
        <div className="sr-card sr-change">
          <div className="sr-formats is-compact" role="radiogroup" aria-label="Format">
            {ROOM_FORMATS.map((f) => {
              const Icon = FORMAT_ICONS[f.id] || Code2;
              return (
                <button key={f.id} type="button" role="radio" aria-checked={room.mode === f.id} className={`sr-format ${room.mode === f.id ? 'is-on' : ''}`}
                  onClick={() => { if (room.mode !== f.id) { update((prev) => switchFormat(prev, f.id)); setHintStep(0); } }}>
                  <span className="sr-format-top"><Icon size={15} aria-hidden="true" /><strong>{R.formats?.[f.id] || f.label}</strong><em>{f.minutes}m</em></span>
                </button>
              );
            })}
          </div>
          {room.mode === 'dsa' ? (
            <ProblemPicker
              {...{ problems, locale, defaultLocale, topicOf, t }}
              value={room.problemSlug}
              autoFocus
              onChange={(slug) => {
                const prob = problems.find((p) => p.slug === slug);
                update((prev) => (prob ? withProblem(prev, prob) : withPrompt(prev, '')));
                setHintStep(0);
                setChanging(false);
              }}
            />
          ) : (
            <PromptPicker mode={room.mode} value={room.promptTitle} onChange={(title) => update((prev) => withPrompt(prev, title))} />
          )}
        </div>
      )}

      <div className="sr-room-grid">
        <div className="sr-main">
          {problem && (
            <ExerciseCard {...{ problem, languages, locale, defaultLocale, t, R, topicOf, titleOf, hintStep, setHintStep, isCandidate, onOpenProblem, onOpenViewer }} />
          )}

          <div className="sr-card sr-notes">
            <div className="sr-notes-bar">
              <div className="sr-seg is-compact" role="tablist" aria-label="Notes view">
                {[['write', R.edit || 'Write'], ['preview', 'Preview']].map(([id, label]) => (
                  <button key={id} type="button" role="tab" aria-selected={notesView === id} className={notesView === id ? 'is-on' : ''}
                    onClick={() => { setNotesView(id); if (id === 'write') window.setTimeout(() => textareaRef.current?.focus(), 0); }}>
                    {label}
                  </button>
                ))}
              </div>
              {notesView === 'write' && (
                <div className="sr-snippets" aria-label="Insert">
                  <button type="button" onClick={() => insertSnippet('```\n', '', '\n```')}>Code</button>
                  <button type="button" onClick={() => insertSnippet('```mermaid\nflowchart LR\n    ', 'A --> B', '\n```')}>Diagram</button>
                  <button type="button" onClick={() => insertSnippet('$$\n', '', '\n$$')}>Math</button>
                  <button type="button" onClick={() => insertSnippet('| ', 'Col 1', ' | Col 2 |\n| --- | --- |\n|  |  |')}>Table</button>
                </div>
              )}
              <span className="sr-muted sr-notes-meta">{words} words · saved</span>
            </div>
            {notesView === 'write' ? (
              <textarea
                ref={textareaRef}
                className="sr-notes-input"
                value={room.notes}
                onChange={(e) => update({ notes: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) { e.preventDefault(); setNotesView('preview'); } }}
                placeholder="Markdown, ```code```, $O(n \log n)$ maths and ```mermaid diagrams"
                spellCheck={false}
                aria-label="Notes"
              />
            ) : (
              <div className="sr-notes-preview" onDoubleClick={() => { setNotesView('write'); window.setTimeout(() => textareaRef.current?.focus(), 0); }} title="Double-click to write">
                <RichTextInterpreter content={room.notes} format="markdown" />
              </div>
            )}
          </div>
        </div>

        {!focus && (
          <aside className="sr-side" aria-label="Session">
            <div className="sr-card sr-timer">
              <div className="sr-card-head">
                <h2>Timer</h2>
                <div className="sr-chips" role="group" aria-label="Length">
                  {TIMER_PRESETS.map((m) => (
                    <button key={m} type="button" className={room.timerDurationSec === m * 60 ? 'is-on' : ''} aria-pressed={room.timerDurationSec === m * 60} onClick={() => update((prev) => resetTimer(prev, m * 60))}>{m}m</button>
                  ))}
                </div>
              </div>
              <div className={`sr-timer-face ${timeState}`} aria-live="off">{formatClock(left)}</div>
              <div className="sr-bar" aria-hidden="true"><span style={{ width: `${timePct}%` }} /></div>
              {left === 0 && <p className="sr-timer-note">Time’s up. Wrap up and score the session.</p>}
              <div className="sr-row">
                <Button variant="solid" size="sm" onClick={toggleTimer}>
                  {room.timerRunning ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
                  {room.timerRunning ? (R.pause || 'Pause') : left < room.timerDurationSec && left > 0 ? 'Resume' : (R.start || 'Start')}
                </Button>
                <Button variant="outlined" size="sm" onClick={() => update((prev) => resetTimer(prev))}>
                  <RotateCcw size={14} aria-hidden="true" /> {R.reset || 'Reset'}
                </Button>
              </div>
            </div>

            <div className="sr-card sr-stages">
              <div className="sr-card-head">
                <h2>{R.stageChecklist || 'Stages'}</h2>
                <span className="sr-count">{done}/{fmt.stages.length}</span>
              </div>
              <div className="sr-bar" aria-hidden="true"><span style={{ width: `${stagePct}%` }} /></div>
              <ol className="sr-stage-list">
                {fmt.stages.map((stage, i) => (
                  <li key={stage}>
                    <label className={room.checklist[i] ? 'is-done' : ''}>
                      <input type="checkbox" checked={Boolean(room.checklist[i])}
                        onChange={() => update((prev) => { const list = [...prev.checklist]; list[i] = !list[i]; return { ...prev, checklist: list }; })} />
                      <span className="sr-stage-n">{i + 1}</span>
                      <span>{stage}</span>
                    </label>
                  </li>
                ))}
              </ol>
            </div>

            <div className="sr-card sr-score">
              <div className="sr-card-head">
                <h2>Scorecard</h2>
                {avg && !isCandidate && <span className="sr-count">{avg} / 4</span>}
              </div>
              <div className="sr-you-row">
                <span className="sr-muted">You are</span>
                <RoleSwitch value={profile.role} onChange={(role) => updateProfile({ role })} t={t} compact />
              </div>
              {isCandidate ? (
                <p className="sr-muted sr-score-hidden">The scorecard is for the interviewer. Switch role to rate the session yourself.</p>
              ) : (
                <>
                  <div className="sr-rubric">
                    {RUBRIC_DIMENSIONS.map((d) => {
                      const val = room.scores?.[d.id] || 0;
                      return (
                        <div key={d.id} className="sr-rubric-row">
                          <span>{d.label}</span>
                          <div className="sr-scale" role="radiogroup" aria-label={d.label}>
                            {[1, 2, 3, 4].map((n) => (
                              <button key={n} type="button" role="radio" aria-checked={val === n} className={val === n ? 'is-on' : ''}
                                onClick={() => update((prev) => ({ ...prev, scores: { ...prev.scores, [d.id]: prev.scores?.[d.id] === n ? 0 : n } }))}>{n}</button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className={`sr-signal ${avg ? 'is-set' : ''}`}><span>{R.signal || 'Signal'}</span><strong>{signal}</strong></div>
                </>
              )}
              <div className="sr-row">
                <Button variant="outlined" size="sm" onClick={() => debrief(false)}>
                  {copied === 'debrief' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied === 'debrief' ? (R.copied || 'Copied') : (R.copyDebrief || 'Copy debrief')}
                </Button>
                <Button variant="outlined" size="sm" onClick={() => debrief(true)}>
                  <Download size={14} aria-hidden="true" /> {R.exportMd || 'Export .md'}
                </Button>
              </div>
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}

// The problem, its links, and hints revealed one step at a time.
function ExerciseCard({ problem, languages, locale, defaultLocale, t, R, topicOf, titleOf, hintStep, setHintStep, isCandidate, onOpenProblem, onOpenViewer }) {
  const title = titleOf(problem);
  const solutions = problem.solutions ? Object.entries(languages).filter(([id]) => problem.solutions[id]) : [];
  const resources = resourcesFor(problem.resources, locale, defaultLocale).slice(0, 4);
  const practiceUrl = problem.problem_url || problem.leetcode_url;
  const hasStep3 = solutions.length > 0 || resources.length > 0;
  const steps = [
    { n: 1, icon: Lightbulb, label: 'Pattern', body: problem.optimal_approach || topicOf(problem.category_id) },
    { n: 2, icon: Eye, label: 'Target complexity', body: <>{t.problems?.time || 'Time'} <code>{problem.time_complexity || '—'}</code> · {t.problems?.space || 'Space'} <code>{problem.space_complexity || '—'}</code></> },
    ...(hasStep3 ? [{ n: 3, icon: FileCode2, label: 'Solutions & walkthroughs' }] : []),
  ];
  return (
    <div className="sr-card sr-exercise">
      <div className="sr-exercise-head">
        <div className="sr-tags">
          <span className="sr-tag sr-tag--num">{problemNumber(problem)}</span>
          {topicOf(problem.category_id) && <span className="sr-tag">{topicOf(problem.category_id)}</span>}
          {(problem.neetcode_lists || []).slice(0, 2).map((l) => <span key={l} className="sr-tag is-subtle">{l}</span>)}
        </div>
        <div className="sr-row">
          {onOpenProblem && <button type="button" className="sr-ghost-btn" onClick={() => onOpenProblem(problem.slug)}><BookOpen size={14} aria-hidden="true" /> {R.openProblem || 'Open problem'}</button>}
          {practiceUrl && <a className="sr-ghost-btn" href={practiceUrl} target="_blank" rel="noopener noreferrer">{R.practice || 'Practice'} <ArrowUpRight size={14} aria-hidden="true" /></a>}
        </div>
      </div>

      <div className="sr-hints">
        <div className="sr-hints-head">
          <span>Hints</span>
          <span className="sr-muted">{hintStep}/{steps.length} revealed</span>
          {hintStep > 0 && <button type="button" className="sr-link" onClick={() => setHintStep(0)}>Hide all</button>}
        </div>
        <ol className="sr-hint-steps">
          {steps.map((s) => {
            const open = hintStep >= s.n;
            const next = hintStep === s.n - 1;
            const Icon = s.icon;
            const locked = s.n === 3 && isCandidate;
            return (
              <li key={s.n} className={open ? 'is-open' : ''}>
                {open ? (
                  <div className="sr-hint-body">
                    <strong><Icon size={14} aria-hidden="true" /> {s.label}</strong>
                    {s.n < 3 ? <span>{s.body}</span> : (
                      <div className="sr-hint-links">
                        {solutions.map(([id, name]) => (
                          <button key={id} type="button" className="sr-pill" onClick={() => onOpenViewer?.({
                            url: problem.solutions[id], title: `${title} — ${name}`, kind: 'code', solutionLang: id,
                            solutions: problem.solutions, problemTitle: title, problemSlug: problem.slug,
                          })}><LanguageIcon lang={id} size={13} /> {name}</button>
                        ))}
                        {resources.map((r) => (
                          <button key={r.kind + r.url} type="button" className="sr-pill is-resource" onClick={() => onOpenViewer?.({
                            url: r.url, title: `${title} — ${r.title}`, kind: r.kind === 'video' ? 'video' : 'article', problemTitle: title,
                          })}>{r.kind === 'video' ? <Play size={12} aria-hidden="true" /> : <BookOpen size={12} aria-hidden="true" />}<span>{r.title}</span></button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <button type="button" className="sr-hint-reveal" disabled={!next || locked} onClick={() => setHintStep(s.n)}
                    title={locked ? 'Hidden while you are the candidate' : next ? `Reveal ${s.label.toLowerCase()}` : 'Reveal the earlier hints first'}>
                    <Icon size={14} aria-hidden="true" /> {s.n}. {locked ? `${s.label} (hidden for candidates)` : `Reveal ${s.label.toLowerCase()}`}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
