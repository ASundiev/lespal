import React, { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
// — shadcn/ui components —
import { Button } from "@/components/ui/button";
import { useMediaQuery } from "@/hooks/use-media-query";
import { LessonStack } from "@/components/LessonStack";
import { AddLessonModal } from "@/components/AddLessonModal";
import { CopyPlus, Search, ChevronDown, ImageUp, Loader2, LogOut } from 'lucide-react';
import { CategoryTabs } from "@/components/ui/CategoryTabs";
import { SongCard } from "@/components/SongCard";
import { useAuth } from "@lespal/auth";
import * as libraryApi from "@lespal/library";
import { LESPAL_MEMBER_EMAILS, LESPAL_WORKSPACE_ID, isLespalMember } from "@/lib/sharedWorkspace";
import { readBestLibraryCache, writeLibraryCache } from "@/lib/libraryCache";

const PILOT = import.meta.env.MODE === 'pilot';
const BUILD_ID = PILOT ? 'one-origin-pilot' : '2026-06-23-resilience';

function applyDatabaseChange(rows, payload) {
  const id = payload.new?.id || payload.old?.id;
  if (!id) return rows;
  if (payload.eventType === 'DELETE') return rows.filter(row => row.id !== id);
  const next = payload.new;
  const existingIndex = rows.findIndex(row => row.id === id);
  if (existingIndex === -1) return [next, ...rows];
  return rows.map(row => row.id === id ? next : row);
}


// ---------------------------
// SONGS LOGIC (Inline for now)
// ---------------------------
const SONG_STATUSES = ["rehearsing", "want", "studied"];
const songCategory = status => status === "recorded" ? "studied" : status || SONG_STATUSES[0];

async function findArtworkUrl(artist, title) {
  if (!artist && !title) return "";
  const q = encodeURIComponent(`${artist} ${title}`.trim());
  const url = `https://itunes.apple.com/search?term=${q}&entity=song&limit=1`;
  const res = await fetch(url);
  if (!res.ok) return "";
  const data = await res.json();
  const artwork100 = data?.results?.[0]?.artworkUrl100;
  if (!artwork100) return "";
  return artwork100.replace(/100x100bb\.jpg$/, "512x512bb.jpg");
}

function AddSongModal({ open, onClose, onSubmit, onDelete, initial }) {
  const isEdit = !!initial;
  const [title, setTitle] = useState(initial?.title || "");
  const [artist, setArtist] = useState(initial?.artist || "");
  const [status, setStatus] = useState(initial?.status || SONG_STATUSES[0]);
  const [tabsLink, setTabsLink] = useState(initial?.tabs_link || "");
  const [videoLink, setVideoLink] = useState(initial?.video_link || "");
  const [recordingLink, setRecordingLink] = useState(initial?.recording_link || "");
  const [artworkUrl, setArtworkUrl] = useState(initial?.artwork_url || "");
  const [notes, setNotes] = useState(initial?.notes || "");
  const [fetchingCover, setFetchingCover] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    setTitle(initial?.title || "");
    setArtist(initial?.artist || "");
    setStatus(initial?.status || SONG_STATUSES[0]);
    setTabsLink(initial?.tabs_link || "");
    setVideoLink(initial?.video_link || "");
    setRecordingLink(initial?.recording_link || "");
    setArtworkUrl(initial?.artwork_url || "");
    setNotes(initial?.notes || "");
    setSaveError("");
  }, [initial, open]);

  function reset() {
    setTitle(""); setArtist(""); setStatus(SONG_STATUSES[0]);
    setTabsLink(""); setVideoLink(""); setRecordingLink("");
    setArtworkUrl(""); setNotes("");
  }

  const handleSubmit = async () => {
    setSaving(true);
    setSaveError("");
    try {
      await onSubmit({
        ...(isEdit ? { id: initial.id, expected_updated_at: initial.updated_at } : {}),
        title: title.trim(),
        artist: artist.trim(),
        status,
        tabs_link: tabsLink.trim(),
        video_link: videoLink.trim(),
        recording_link: recordingLink.trim(),
        artwork_url: artworkUrl.trim(),
        notes: notes.trim()
      });
      reset();
      onClose();
    } catch (error) {
      setSaveError(error?.message || 'Could not save this song');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm('Delete this song from the shared library?')) return;
    setSaving(true);
    setSaveError('');
    try {
      await onDelete(initial.id, initial.updated_at);
      onClose();
    } catch (error) {
      setSaveError(error?.message || 'Could not delete this song');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div role="dialog" aria-modal="true" aria-label={isEdit ? 'Edit song' : 'Add song'} className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      {/* Backdrop with blur */}
      <div
        className="absolute inset-0 bg-[rgba(0,0,0,0.8)] backdrop-blur-md"
        onClick={() => { if (!saving) { reset(); onClose(); } }}
      />

      {/* Modal Card */}
      <div
        className="relative z-10 flex max-h-[100dvh] w-full max-w-[720px] flex-col overflow-hidden rounded-t-[24px] sm:max-h-[calc(100dvh-2rem)] sm:rounded-[24px]"
        style={{
          background: 'linear-gradient(217.06deg, #191719 21.52%, #171C1F 102.2%)',
          border: '1px solid transparent',
          backgroundImage: 'linear-gradient(217.06deg, #191719 21.52%, #171C1F 102.2%), linear-gradient(267.73deg, #3F3069 1.5%, #2E6449 99.17%)',
          backgroundOrigin: 'border-box',
          backgroundClip: 'padding-box, border-box',
        }}
      >
        {/* Card Header - Static title only */}
        <div className="flex items-center px-[24px] py-[12px] border-b border-[#2c2a30]">
          <span className="text-[rgba(255,255,255,0.48)] font-medium font-['Inter_Tight'] text-[12px] leading-[20px] tracking-[0.04em] uppercase">
            {isEdit ? "Edit Song" : "Add Song"}
          </span>
        </div>

        {/* Card Content */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-[36px] flex flex-col">
          {/* Content Container */}
          <div className="flex flex-col gap-6 flex-1">
            {/* Title & Artist Row */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col gap-2">
                <label className="text-[rgba(255,255,255,0.48)] font-medium font-['Inter_Tight'] text-[12px] leading-[20px] tracking-[0.04em] uppercase">
                  Title
                </label>
                <input
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  className="px-4 py-3 rounded-[12px] bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.08)] text-white font-['Inter'] text-[14px] leading-[1.6] focus:outline-none focus:border-[rgba(255,255,255,0.24)] transition-colors placeholder:text-[rgba(255,255,255,0.32)]"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label className="text-[rgba(255,255,255,0.48)] font-medium font-['Inter_Tight'] text-[12px] leading-[20px] tracking-[0.04em] uppercase">
                  Artist
                </label>
                <input
                  value={artist}
                  onChange={e => setArtist(e.target.value)}
                  className="px-4 py-3 rounded-[12px] bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.08)] text-white font-['Inter'] text-[14px] leading-[1.6] focus:outline-none focus:border-[rgba(255,255,255,0.24)] transition-colors placeholder:text-[rgba(255,255,255,0.32)]"
                />
              </div>
            </div>

            {/* Status Select */}
            <div className="flex flex-col gap-2">
              <label className="text-[rgba(255,255,255,0.48)] font-medium font-['Inter_Tight'] text-[12px] leading-[20px] tracking-[0.04em] uppercase">
                Status
              </label>
              <div className="relative">
                <select
                  value={status}
                  onChange={e => setStatus(e.target.value)}
                  className="w-full appearance-none px-4 py-3 pr-10 rounded-[12px] bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.08)] text-white font-['Inter'] text-[14px] leading-[1.6] focus:outline-none focus:border-[rgba(255,255,255,0.24)] transition-colors cursor-pointer"
                >
                  {(status === 'recorded' ? [...SONG_STATUSES, 'recorded'] : SONG_STATUSES).map(s => <option key={s} value={s}>{s}</option>)}
                </select>
                <ChevronDown size={20} className="absolute right-4 top-1/2 -translate-y-1/2 text-[rgba(255,255,255,0.48)] pointer-events-none" />
              </div>
            </div>

            {/* Links Row */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="flex flex-col gap-2">
                <label className="text-[rgba(255,255,255,0.48)] font-medium font-['Inter_Tight'] text-[12px] leading-[20px] tracking-[0.04em] uppercase">
                  Tabs Link
                </label>
                <input
                  value={tabsLink}
                  onChange={e => setTabsLink(e.target.value)}
                  className="px-4 py-3 rounded-[12px] bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.08)] text-white font-['Inter'] text-[14px] leading-[1.6] focus:outline-none focus:border-[rgba(255,255,255,0.24)] transition-colors placeholder:text-[rgba(255,255,255,0.32)]"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label className="text-[rgba(255,255,255,0.48)] font-medium font-['Inter_Tight'] text-[12px] leading-[20px] tracking-[0.04em] uppercase">
                  Video Link
                </label>
                <input
                  value={videoLink}
                  onChange={e => setVideoLink(e.target.value)}
                  className="px-4 py-3 rounded-[12px] bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.08)] text-white font-['Inter'] text-[14px] leading-[1.6] focus:outline-none focus:border-[rgba(255,255,255,0.24)] transition-colors placeholder:text-[rgba(255,255,255,0.32)]"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label className="text-[rgba(255,255,255,0.48)] font-medium font-['Inter_Tight'] text-[12px] leading-[20px] tracking-[0.04em] uppercase">
                  Recording Link
                </label>
                <input
                  value={recordingLink}
                  onChange={e => setRecordingLink(e.target.value)}
                  className="px-4 py-3 rounded-[12px] bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.08)] text-white font-['Inter'] text-[14px] leading-[1.6] focus:outline-none focus:border-[rgba(255,255,255,0.24)] transition-colors placeholder:text-[rgba(255,255,255,0.32)]"
                />
              </div>
            </div>

            {/* Artwork URL with icon inside */}
            <div className="flex flex-col gap-2">
              <label className="text-[rgba(255,255,255,0.48)] font-medium font-['Inter_Tight'] text-[12px] leading-[20px] tracking-[0.04em] uppercase">
                Artwork URL
              </label>
              <div className="relative">
                <input
                  value={artworkUrl}
                  onChange={e => setArtworkUrl(e.target.value)}
                  placeholder="Will try to auto-fill from Apple Music"
                  className="w-full px-4 py-3 pr-12 rounded-[8px] bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.12)] text-white font-['Inter'] text-[14px] leading-[1.5] focus:outline-none focus:border-[rgba(255,255,255,0.24)] transition-colors placeholder:text-[rgba(255,255,255,0.32)]"
                />
                <button
                  type="button"
                  aria-label="Find album artwork"
                  onClick={async () => {
                    try {
                      setFetchingCover(true);
                      setSaveError("");
                      const url = await findArtworkUrl(artist, title);
                      if (url) setArtworkUrl(url);
                      else setSaveError("No cover found");
                    } catch (error) {
                      setSaveError(error?.message || "Could not fetch artwork");
                    } finally {
                      setFetchingCover(false);
                    }
                  }}
                  disabled={fetchingCover}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-[rgba(255,255,255,0.48)] hover:text-[rgba(255,255,255,0.8)] transition-colors disabled:opacity-50"
                >
                  {fetchingCover ? (
                    <Loader2 size={20} className="animate-spin" />
                  ) : (
                    <ImageUp size={20} />
                  )}
                </button>
              </div>
            </div>

            {/* Notes */}
            <div className="flex flex-col gap-2">
              <label className="text-[rgba(255,255,255,0.48)] font-medium font-['Inter_Tight'] text-[12px] leading-[20px] tracking-[0.04em] uppercase">
                Notes
              </label>
              <textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                rows={4}
                className="px-4 py-3 rounded-[12px] bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.08)] text-white font-['Inter'] text-[14px] leading-[1.6] resize-none focus:outline-none focus:border-[rgba(255,255,255,0.24)] transition-colors placeholder:text-[rgba(255,255,255,0.32)]"
              />
            </div>
          </div>

          {/* Footer Buttons */}
          {saveError && <p role="alert" className="mt-4 text-sm text-red-300">{saveError}</p>}
          <div className="flex items-center justify-end gap-4 mt-6">
            {isEdit && onDelete && (
              <Button variant="glass" className="mr-auto text-red-300" disabled={saving} onClick={handleDelete}>
                Delete song
              </Button>
            )}
            <Button variant="glass" disabled={saving} onClick={() => { reset(); onClose(); }}>
              Cancel
            </Button>
            <Button onClick={handleSubmit} disabled={saving || !title.trim()}>
              {saving && <Loader2 size={18} className="animate-spin" />}
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function SongsTab({ items, loading, onEdit }) {
  const [q, setQ] = useState("");
  const [activeCategory, setActiveCategory] = useState("rehearsing");

  // Aggregate songs by title+artist to dedupe
  const aggregated = useMemo(() => {
    if (PILOT) return items.map(song => ({ ...song, statuses: [songCategory(song.status)] }));
    const map = new Map();
    const norm = (s) => (s || "").trim().toLowerCase();
    for (const s of items) {
      const key = `${norm(s.title)}||${norm(s.artist)}`;
      if (!map.has(key)) map.set(key, { _key: key, id: s.id || key, title: s.title || "", artist: s.artist || "", status: s.status || SONG_STATUSES[0], statuses: new Set(), artwork_url: s.artwork_url || "", tabs_link: s.tabs_link || "", video_link: s.video_link || "", recording_link: s.recording_link || "", notes: s.notes || "", updated_at: s.updated_at || "" });
      const g = map.get(key);
      if (s.status) {
        g.statuses.add(songCategory(s.status));
      }
      if (!g.artwork_url && s.artwork_url) g.artwork_url = s.artwork_url;
      if (!g.tabs_link && s.tabs_link) g.tabs_link = s.tabs_link;
      if (!g.video_link && s.video_link) g.video_link = s.video_link;
      if (!g.recording_link && s.recording_link) g.recording_link = s.recording_link;
      if (!g.notes && s.notes) g.notes = s.notes;
    }
    return Array.from(map.values()).map(g => ({ ...g, statuses: Array.from(g.statuses) }));
  }, [items]);

  const CATEGORIES = useMemo(() => {
    const counts = aggregated.reduce((acc, s) => {
      s.statuses.forEach(st => {
        acc[st] = (acc[st] || 0) + 1;
      });
      return acc;
    }, {});

    return [
      { value: "rehearsing", label: "Rehearsing", count: counts.rehearsing || 0 },
      { value: "want", label: "Want", count: counts.want || 0 },
      { value: "studied", label: "Studied", count: counts.studied || 0 },
    ];
  }, [aggregated]);

  // Filter by search and category
  const visible = useMemo(() => {
    return aggregated.filter(s => {
      const matchesSearch = (`${s.title || ""} ${s.artist || ""}`).toLowerCase().includes(q.toLowerCase());
      const matchesCategory = s.statuses.includes(activeCategory);
      return matchesSearch && matchesCategory;
    });
  }, [aggregated, q, activeCategory]);

  return (
    <div className="mx-auto max-w-[1440px] px-[36px] pt-[60px] space-y-[24px] pb-20 md:pb-[24px]">
      {/* Header Row: Tabs and Search */}
      <div className="flex flex-wrap gap-[16px] items-center justify-between">
        {/* Category Tabs */}
        <CategoryTabs
          categories={CATEGORIES}
          activeCategory={activeCategory}
          onCategoryChange={setActiveCategory}
        />

        {/* Search Input - Glass Style */}
        <div className="relative min-w-[120px] w-[295px]">
          <input
            type="text"
            placeholder="Quick search..."
            value={q}
            onChange={e => setQ(e.target.value)}
            className="w-full bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.12)] rounded-[8px] px-[16px] py-[12px] pr-[40px] font-['Inter'] font-normal text-[14px] leading-[150%] text-[rgba(255,255,255,0.8)] placeholder-[rgba(255,255,255,0.8)] focus:outline-none focus:border-[rgba(255,255,255,0.24)]"
          />
          <Search size={16} className="absolute right-[16px] top-1/2 -translate-y-1/2 text-[rgba(255,255,255,0.48)]" />
        </div>
      </div>

      {/* Loading State */}
      {loading && <div className="text-sm text-[rgba(255,255,255,0.48)]">Loading...</div>}

      {/* Songs Grid - 2 columns, 12px gap */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-[12px]">
        {visible.map(song => (
          <SongCard key={song.id} song={song} onEdit={onEdit} />
        ))}
      </div>

      {/* Empty State */}
      {!loading && visible.length === 0 && (
        <div className="text-center py-[48px] text-[rgba(255,255,255,0.48)]">
          No songs in this category
        </div>
      )}
    </div>
  );
}


// ---------------------------
// APP
// ---------------------------
export default function App({ initialLibrary, onInitialLessonsReady } = {}) {
  const { user, loading: authLoading, signOut } = useAuth();
  const [tab, setTab] = useState("lessons");
  const [isTabPending, startTabTransition] = useTransition();
  const isMobile = useMediaQuery("(max-width: 768px)");
  const userIsMember = PILOT ? Boolean(user) : isLespalMember(user);

  // Read the shared library from the server after authentication.
  const [songs, setSongs] = useState([]);
  const [lessons, setLessons] = useState([]);
  const [loadingSongs, setLoadingSongs] = useState(true);
  const [loadingLessons, setLoadingLessons] = useState(true);
  const [lessonsError, setLessonsError] = useState(null);
  const [songsError, setSongsError] = useState(null);
  const [signOutError, setSignOutError] = useState(null);
  const [libraryWarning, setLibraryWarning] = useState(null);
  const [cacheLoadedAt, setCacheLoadedAt] = useState(null);
  const [realtimeStatus, setRealtimeStatus] = useState('CONNECTING');
  const songsRequestRef = useRef(0);
  const lessonsRequestRef = useRef(0);
  const [openLessonModal, setOpenLessonModal] = useState(false);
  const [editingLesson, setEditingLesson] = useState(null);
  const [lessonCountAtOpen, setLessonCountAtOpen] = useState(null);
  const [openAddSong, setOpenAddSong] = useState(false);
  const [editingSong, setEditingSong] = useState(null);

  const handleTabChange = (nextTab) => {
    startTabTransition(() => setTab(nextTab));
  };

  // Load songs directly from the permanent shared library.
  const loadSongs = useCallback(async ({ silent = false, initialRequest } = {}) => {
    const requestId = ++songsRequestRef.current;
    if (!silent) setLoadingSongs(true);
    try {
      const s = await (initialRequest ?? libraryApi.listSongs());
      s.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
      if (requestId === songsRequestRef.current) {
        setSongs(s);
        setSongsError(null);
      }
    } catch (error) {
      if (requestId === songsRequestRef.current) {
        setSongsError(error?.message || 'Could not load songs');
      }
    } finally {
      if (requestId === songsRequestRef.current) setLoadingSongs(false);
    }
  }, []);

  // Load lessons directly from the shared library.
  const loadLessons = useCallback(async ({ silent = false, initialRequest } = {}) => {
    const requestId = ++lessonsRequestRef.current;
    if (!silent) setLoadingLessons(true);
    try {
      const l = await (initialRequest ?? libraryApi.listLessons());
      if (requestId === lessonsRequestRef.current) {
        setLessons(l);
        setLessonsError(null);
        setLibraryWarning(null);
        setCacheLoadedAt(null);
      }
    } catch (error) {
      if (requestId === lessonsRequestRef.current) {
        if (silent && !PILOT) {
          setLibraryWarning('Could not refresh from the database. Showing the last saved copy on this device.');
        } else {
          setLessonsError(error?.message || 'Could not load lessons');
        }
      }
    } finally {
      if (requestId === lessonsRequestRef.current) setLoadingLessons(false);
    }
  }, []);

  // Enriched Lessons (mapping song IDs to objects)
  const enrichedLessons = useMemo(() => {
    const songById = Object.fromEntries(songs.map(s => [String(s.id), s]));
    return lessons.map(l => {
      const ids = String(l.topics || "").split(",").filter(Boolean);
      const lessonSongs = ids.map(id => songById[id] || { title: `Unknown (${id})`, artist: 'Unknown' });
      return { ...l, songs: lessonSongs };
    });
  }, [lessons, songs]);

  // Both accounts load the same permanent shared library.
  useEffect(() => {
    if (user && userIsMember) {
      const cached = PILOT ? null : readBestLibraryCache(LESPAL_WORKSPACE_ID);
      if (cached) {
        setSongs(cached.songs);
        setLessons(cached.lessons);
        setCacheLoadedAt(cached.cachedAt || null);
        setLoadingSongs(false);
        setLoadingLessons(false);
      } else {
        setSongs([]);
        setLessons([]);
      }
      loadSongs({ silent: Boolean(cached), initialRequest: initialLibrary?.songs });
      loadLessons({ silent: Boolean(cached), initialRequest: initialLibrary?.lessons });
    }
  }, [user, userIsMember, loadSongs, loadLessons, initialLibrary]);

  useEffect(() => {
    if (!loadingLessons) onInitialLessonsReady?.();
  }, [loadingLessons, onInitialLessonsReady]);

  useEffect(() => {
    if (!PILOT && !loadingSongs && !loadingLessons) {
      writeLibraryCache(LESPAL_WORKSPACE_ID, songs, lessons);
    }
  }, [songs, lessons, loadingSongs, loadingLessons]);

  // Supabase Realtime is the source of truth between the two open devices.
  // Mutations are also applied immediately below, so the author never waits
  // for the websocket round-trip to see their own change.
  useEffect(() => {
    const { subscribeToLibrary } = libraryApi.features;
    if (!subscribeToLibrary || !userIsMember) return undefined;

    return subscribeToLibrary((table, payload) => {
      if (table === 'lessons') {
        setLessons(rows => applyDatabaseChange(rows, payload)
          .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))));
      } else {
        setSongs(rows => applyDatabaseChange(rows, payload)
          .sort((a, b) => (a.title || '').localeCompare(b.title || '')));
      }
    }, setRealtimeStatus);
  }, [userIsMember]);

  // Revalidate after mobile browsers restore the page. If the websocket is
  // unavailable, a lightweight poll keeps both devices convergent.
  useEffect(() => {
    const refreshLibrary = () => {
      if (userIsMember && document.visibilityState === 'visible') {
        loadSongs({ silent: true });
        loadLessons({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', refreshLibrary);
    window.addEventListener('pageshow', refreshLibrary);
    window.addEventListener('online', refreshLibrary);
    return () => {
      document.removeEventListener('visibilitychange', refreshLibrary);
      window.removeEventListener('pageshow', refreshLibrary);
      window.removeEventListener('online', refreshLibrary);
    };
  }, [userIsMember, loadSongs, loadLessons]);

  useEffect(() => {
    if (!userIsMember || realtimeStatus === 'SUBSCRIBED') return undefined;
    const intervalId = window.setInterval(() => {
      if (!PILOT || document.visibilityState === 'visible') {
        loadSongs({ silent: true });
        loadLessons({ silent: true });
      }
    }, 30000);
    return () => window.clearInterval(intervalId);
  }, [userIsMember, realtimeStatus, loadSongs, loadLessons]);

  // Show loading state
  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#161616] flex items-center justify-center">
        <Loader2 size={32} className="animate-spin text-white" />
      </div>
    );
  }

  // AppShell owns login rendering. Keep a safe fallback for stale lazy renders.
  if (!user) return null;

  if (!userIsMember) {
    return (
      <div className="min-h-screen bg-[#161616] text-white flex items-center justify-center px-6">
        <div className="max-w-md text-center space-y-4">
          <img src={`${import.meta.env.BASE_URL}logo-dark.svg`} alt="Lespal" className="mx-auto w-[120px] h-auto opacity-80" />
          <h1 className="font-['Inter_Tight'] text-2xl font-semibold">This account is not part of Lespal</h1>
          <p className="text-white/60 text-sm leading-6">
            You are signed in as {user.email}. Lespal is currently shared only by{' '}
            {LESPAL_MEMBER_EMAILS.join(' and ')}.
          </p>
          <Button onClick={signOut}>Sign out</Button>
        </div>
      </div>
    );
  }

  const handleUpsertSong = async (payload) => {
    const saved = payload?.id
      ? await libraryApi.updateSong(payload.id, payload)
      : await libraryApi.createSong(payload);
    ++songsRequestRef.current;
    setLoadingSongs(false);
    setSongs(rows => applyDatabaseChange(rows, { eventType: 'UPDATE', new: saved, old: {} })
      .sort((a, b) => (a.title || '').localeCompare(b.title || '')));
    if (PILOT) loadSongs({ silent: true });
    return saved;
  };

  const handleUpsertLesson = async (payload) => {
    const saved = payload?.id
      ? await libraryApi.updateLesson(payload.id, payload)
      : await libraryApi.createLesson(payload);
    ++lessonsRequestRef.current;
    setLoadingLessons(false);
    setLessons(rows => applyDatabaseChange(rows, { eventType: 'UPDATE', new: saved, old: {} })
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))));
    if (PILOT) loadLessons({ silent: true });
    return saved;
  };

  const handleDeleteLesson = async (id, expectedUpdatedAt) => {
    await libraryApi.deleteLesson(id, expectedUpdatedAt);
    ++lessonsRequestRef.current;
    setLoadingLessons(false);
    setLessons(rows => rows.filter(lesson => lesson.id !== id));
    if (PILOT) loadLessons({ silent: true });
  };

  const handleDeleteSong = async (id, expectedUpdatedAt) => {
    await libraryApi.features.deleteSong(id, expectedUpdatedAt);
    ++songsRequestRef.current;
    setLoadingSongs(false);
    setSongs(rows => rows.filter(song => song.id !== id));
    loadSongs({ silent: true });
  };

  const handleSignOut = async () => {
    setSignOutError(null);
    try {
      await signOut();
    } catch (error) {
      setSignOutError(error.message);
    }
  };

  return (
    <div data-build-id={BUILD_ID} className="min-h-screen bg-background text-foreground bg-[#161616] overflow-hidden relative font-sans">
      {/* Background Blurs */}
      {/* Background Blurs */}
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
        {/* Left Blur (Cyan/Teal) - Higher and more to the left (half visible) */}
        <div className="absolute top-[6%] -left-[490px] w-[800px] h-[800px] bg-[radial-gradient(circle,rgba(0,174,239,0.5)_0%,rgba(0,174,239,0)_70%)] blur-[210px] mix-blend-screen opacity-100" />
        {/* Right Blur (Purple) - Higher and more to the right (half visible) */}
        <div className="absolute top-[30%] -right-[490px] w-[800px] h-[800px] bg-[radial-gradient(circle,rgba(102,45,145,0.5)_0%,rgba(102,45,145,0)_70%)] blur-[210px] mix-blend-screen opacity-100" />
      </div>

      {/* Header */}
      <div className="sticky top-0 z-40 bg-transparent">
        <div className={`mx-auto max-w-[1440px] px-[36px] py-[24px] flex items-center justify-between h-[92px] transition-all duration-300 ${isMobile ? 'px-[20px] h-auto flex-wrap gap-4' : ''}`}>
          {/* Logo */}
          <div className="flex items-center shrink-0 gap-4">
            <img src={`${import.meta.env.BASE_URL}logo-dark.svg`} alt="Lespal" className="w-[90px] h-[44px]" />
          </div>

          {/* Desktop Tabs */}
          {!isMobile && (
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full backdrop-blur-md">
              <div
                className="absolute inset-0 rounded-full p-[1px] pointer-events-none"
                style={{
                  background: 'linear-gradient(104.59deg, rgba(255, 255, 255, 0.12) 0.76%, rgba(255, 255, 255, 0.0307) 32.78%, rgba(255, 255, 255, 0.0882) 69.11%, rgba(255, 255, 255, 0.0084) 99%)',
                  mask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                  WebkitMask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                  maskComposite: 'exclude',
                  WebkitMaskComposite: 'xor'
                }}
              />
              <div className="flex gap-[20px] px-[24px] py-[12px] rounded-full bg-transparent relative z-10">
                <button onClick={() => handleTabChange('lessons')} className={`text-[16px] font-semibold font-['Inter_Tight'] leading-[20px] transition-all ${tab === 'lessons' ? 'text-white' : 'text-[rgba(255,255,255,0.64)] hover:text-white/80'}`}>Lessons</button>
                <button onClick={() => handleTabChange('songs')} className={`text-[16px] font-semibold font-['Inter_Tight'] leading-[20px] transition-all ${tab === 'songs' ? 'text-white' : 'text-[rgba(255,255,255,0.64)] hover:text-white/80'}`}>Songs</button>
              </div>
            </div>
          )}

          {/* Actions (Icon Only Group) */}
          <div className="flex items-center gap-[12px]">
            <Button
              variant="default" // Primary "Add"
              size="icon"
              aria-label={tab === 'lessons' ? 'Add lesson' : 'Add song'}
              onClick={() => {
                if (tab === 'lessons') {
                  setLessonCountAtOpen(lessons[0]?.remaining_lessons ?? null);
                  setEditingLesson(null);
                  setOpenLessonModal(true);
                }
                else { setEditingSong(null); setOpenAddSong(true); }
              }}
              className="w-[44px] h-[44px] p-[10px]"
            >
              <CopyPlus size={20} strokeWidth={2} />
            </Button>

            {/* Logout */}
            <Button
              variant="glass"
              size="icon"
              onClick={handleSignOut}
              className="w-[44px] h-[44px] hover:text-white"
              title="Sign out"
            >
              <LogOut size={20} strokeWidth={1.5} />
            </Button>
          </div>

          {/* Mobile Tabs */}
          {isMobile && (
            <div className="w-full relative rounded-full backdrop-blur-md">
              {/* Gradient Border - same as desktop */}
              <div
                className="absolute inset-0 rounded-full p-[1px] pointer-events-none"
                style={{
                  background: 'linear-gradient(104.59deg, rgba(255, 255, 255, 0.12) 0.76%, rgba(255, 255, 255, 0.0307) 32.78%, rgba(255, 255, 255, 0.0882) 69.11%, rgba(255, 255, 255, 0.0084) 99%)',
                  mask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                  WebkitMask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                  maskComposite: 'exclude',
                  WebkitMaskComposite: 'xor'
                }}
              />
              <div className="flex items-center justify-center gap-12 px-[32px] py-[14px] rounded-full bg-transparent relative z-10">
                <button onClick={() => handleTabChange('lessons')} className={`text-[18px] font-semibold font-['Inter_Tight'] leading-[1.5] transition-all ${tab === 'lessons' ? 'text-white' : 'text-[rgba(255,255,255,0.64)]'}`}>Lessons</button>
                <button onClick={() => handleTabChange('songs')} className={`text-[18px] font-semibold font-['Inter_Tight'] leading-[1.5] transition-all ${tab === 'songs' ? 'text-white' : 'text-[rgba(255,255,255,0.64)]'}`}>Songs</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 z-10 relative">
        {isTabPending && <div className="sr-only" aria-live="polite">Switching tabs…</div>}
        {signOutError && <p role="alert" className="mx-auto mt-6 max-w-[720px] px-6 text-red-300">{signOutError}</p>}
        {(libraryWarning || cacheLoadedAt) && (
          <div className="mx-auto mt-6 max-w-[720px] px-6">
            <div className="rounded-2xl border border-amber-300/20 bg-amber-300/10 px-4 py-3 text-sm text-amber-100">
              {libraryWarning || `Showing the last saved copy from ${new Date(cacheLoadedAt).toLocaleString()}. Refreshing in the background…`}
            </div>
          </div>
        )}
        {tab === 'lessons' && (
          <div className={`w-full flex justify-center ${isMobile ? 'mt-[24px] px-[16px]' : 'mt-[120px] px-[36px]'}`}>
            {loadingLessons ? (
              <div className="text-center text-white/50 py-20">Loading lessons...</div>
            ) : lessonsError && lessons.length === 0 ? (
              <div className="text-center text-white/50 py-20 space-y-3">
                <div>Could not load lessons: {lessonsError}</div>
                <div className="text-xs text-white/30 max-w-md mx-auto">
                  Your browser could not reach the Lespal database in time. Check the network and try again.
                </div>
                <button onClick={loadLessons} className="underline text-white/80 hover:text-white">Retry</button>
              </div>
            ) : (
              <div className="w-full">
                {lessonsError && <p role="alert" className="mb-4 text-center text-amber-100">Could not refresh lessons. <button onClick={loadLessons} className="underline">Retry</button></p>}
                <LessonStack lessons={enrichedLessons} isMobile={isMobile} onEdit={(lesson) => { setEditingLesson(lesson); setOpenLessonModal(true); }} />
              </div>
            )}
          </div>
        )}
        {tab === 'songs' && (
          <>
            {songsError && (
              <p role="alert" className="mx-auto mt-8 px-6 text-center text-amber-100">
                Could not refresh songs: {songsError} <button onClick={loadSongs} className="underline">Retry</button>
              </p>
            )}
            {(!songsError || songs.length > 0) && (
              <SongsTab
                items={songs}
                loading={loadingSongs}
                onEdit={(s) => { setEditingSong(s); setOpenAddSong(true); }}
              />
            )}
          </>
        )}
      </div>

      {/* Modals */}
      <AddLessonModal
        open={openLessonModal}
        onClose={() => setOpenLessonModal(false)}
        onSubmit={handleUpsertLesson}
        onDelete={handleDeleteLesson}
        songs={songs}
        initial={editingLesson}
        lastLessonCount={lessonCountAtOpen}
      />
      <AddSongModal
        open={openAddSong}
        onClose={() => setOpenAddSong(false)}
        onSubmit={handleUpsertSong}
        onDelete={libraryApi.features.deleteSong ? handleDeleteSong : undefined}
        initial={editingSong}
      />
    </div>
  );
}
