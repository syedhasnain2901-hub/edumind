import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, doc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { AppShell } from '../components/layout/AppShell';
import { ErrorBox } from '../components/shared/ErrorBox';
import { SyllabusSourceBadge } from '../components/shared/SyllabusSourceBadge';
import { CORE_SUBJECTS } from '../config/constants';
import { buildAppError, type AppErrorInfo } from '../config/errors';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { db } from '../lib/firebase';
import { apiFetch } from '../services/api';
import { fetchSyllabusFromAdminDb } from '../services/syllabusDbService';
import { useAppStore } from '../store/AppStoreContext';
import { canonicalizeSubjectName } from '../../shared/pakistaniSyllabusCatalog';

interface StudySession {
  id: string;
  day: string; // 'Monday', 'Tuesday', etc.
  subject: string;
  topic: string;
  durationMinutes: number;
  isDone: boolean;
  isRevision?: boolean;
}

const DAYS_OF_WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAY_CHIPS = [
  { id: 'M', label: 'Mon', fullName: 'Monday' },
  { id: 'T', label: 'Tue', fullName: 'Tuesday' },
  { id: 'W', label: 'Wed', fullName: 'Wednesday' },
  { id: 'T2', label: 'Thu', fullName: 'Thursday' },
  { id: 'F', label: 'Fri', fullName: 'Friday' },
  { id: 'S', label: 'Sat', fullName: 'Saturday' },
  { id: 'S2', label: 'Sun', fullName: 'Sunday' },
];

export function StudyPlannerPage() {
  const { user, profile } = useAuth();
  const { uiLanguage } = useLanguage();
  const navigate = useNavigate();
  const { plannerDraft, setPlannerDraft, journeySetupDraft, pushToast, recordError } = useAppStore();

  const boardCode = journeySetupDraft.boardCode || profile?.board || 'FBISE';
  const grade = journeySetupDraft.grade || profile?.grade || '9';

  const [subjects, setSubjects] = useState<Array<{ name: string; difficulty: 'Easy' | 'Medium' | 'Hard'; examDate: string }>>(() => {
    const futureDate = (daysAhead: number) =>
      new Date(Date.now() + daysAhead * 86400000).toISOString().split('T')[0];
    if (profile?.subjects && profile.subjects.length > 0) {
      return profile.subjects.map((sub, idx) => ({
        name: canonicalizeSubjectName(sub) || sub,
        difficulty: 'Medium' as const,
        examDate:
          profile.examDate && profile.examDate >= futureDate(0)
            ? profile.examDate
            : futureDate(14 + idx * 3),
      }));
    }
    return [
      { name: 'Physics', difficulty: 'Medium', examDate: futureDate(21) },
      { name: 'Chemistry', difficulty: 'Hard', examDate: futureDate(25) },
      { name: 'Mathematics', difficulty: 'Medium', examDate: futureDate(30) },
    ];
  });

  const [newSubName, setNewSubName] = useState('');
  const [newSubExamDate, setNewSubExamDate] = useState(() => new Date(Date.now() + 20 * 86400000).toISOString().split('T')[0]);

  // Custom session state
  const [showAddModal, setShowAddModal] = useState(false);
  const [customDay, setCustomDay] = useState('Monday');
  const [customSubject, setCustomSubject] = useState(subjects[0]?.name || 'Physics');
  const [customTopic, setCustomTopic] = useState('');
  const [customDuration, setCustomDuration] = useState(45);

  const [sessions, setSessions] = useState<StudySession[]>([]);
  const [savedPlanId, setSavedPlanId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [errorInfo, setErrorInfo] = useState<AppErrorInfo | null>(null);
  const [conflictHoursNeeded, setConflictHoursNeeded] = useState<number>(0);
  const [preloadedWeakTopics, setPreloadedWeakTopics] = useState<string[]>([]);
  const [plannerTip, setPlannerTip] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem('edumind_planner_preload');
      if (raw) {
        const parsed = JSON.parse(raw) as string[];
        if (Array.isArray(parsed)) {
          setPreloadedWeakTopics(parsed);
        }
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadSavedPlan() {
      if (!user?.uid) return;
      try {
        const snap = await getDocs(
          query(collection(db, 'plans'), where('uid', '==', user.uid), limit(1)),
        );
        if (cancelled || snap.empty) return;
        const planDoc = snap.docs[0];
        const data = planDoc.data() as {
          sessions?: StudySession[];
          subjects?: Array<{ name: string; difficulty: 'Easy' | 'Medium' | 'Hard'; examDate: string }>;
        };
        setSavedPlanId(planDoc.id);
        if (Array.isArray(data.sessions) && data.sessions.length > 0) {
          setSessions(data.sessions);
        }
        if (Array.isArray(data.subjects) && data.subjects.length > 0) {
          setSubjects(data.subjects);
        }
      } catch {
        // non-blocking
      }
    }
    void loadSavedPlan();
    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  const persistPlanToFirestore = async (nextSessions: StudySession[]) => {
    if (!user?.uid) return;
    const clampedDailyHours = Math.max(1, Math.min(16, Math.round(plannerDraft.dailyHours || 2)));
    const payload = {
      uid: user.uid,
      dailyHours: clampedDailyHours,
      studyDays: plannerDraft.studyDays.slice(0, 7),
      subjects: subjects.slice(0, 20),
      sessions: nextSessions.slice(0, 120).map((s) => ({
        ...s,
        title: `${s.subject}: ${s.topic}`,
      })),
      updatedAt: serverTimestamp(),
    };
    try {
      if (savedPlanId) {
        await updateDoc(doc(db, 'plans', savedPlanId), payload);
      } else {
        const newRef = doc(collection(db, 'plans'));
        await setDoc(newRef, {
          ...payload,
          createdAt: serverTimestamp(),
        });
        setSavedPlanId(newRef.id);
      }
    } catch {
      const err = buildAppError('E-DB-002', uiLanguage);
      setErrorInfo(err);
      recordError(err);
    }
  };

  const generatePlan = async () => {
    setErrorInfo(null);
    setConflictHoursNeeded(0);

    if (subjects.length === 0) {
      return;
    }

    const todayStr = new Date().toISOString().split('T')[0];
    for (const sub of subjects) {
      if (sub.examDate && sub.examDate < todayStr) {
        const err = buildAppError('E-PLAN-001', uiLanguage, `Exam date for ${sub.name} is in the past.`);
        setErrorInfo(err);
        recordError(err);
        return;
      }
    }

    setGenerating(true);

    const chaptersBySubject = new Map<string, Array<{ no: number; title: string; topics?: string[] }>>();
    await Promise.all(
      subjects.map(async (sub) => {
        try {
          const syllabus = await fetchSyllabusFromAdminDb(boardCode, grade, sub.name);
          if (syllabus?.chapters && syllabus.chapters.length > 0) {
            chaptersBySubject.set(sub.name, syllabus.chapters);
          }
        } catch {
          // fall back gracefully
        }
      }),
    );

    const activeDays = DAY_CHIPS.filter((d) => plannerDraft.studyDays.includes(d.id)).map((d) => d.fullName);
    if (activeDays.length === 0) {
      activeDays.push('Monday', 'Wednesday', 'Friday');
    }

    const dailyMinutesAvailable = plannerDraft.dailyHours * 60;
    const totalWeeklyCapacityMinutes = dailyMinutesAvailable * activeDays.length;

    const difficultyMultiplier = { Easy: 0.8, Medium: 1.0, Hard: 1.3 };
    let totalRequiredMinutes = subjects.reduce((acc, sub) => acc + 90 * (difficultyMultiplier[sub.difficulty] || 1.0), 0);
    totalRequiredMinutes += preloadedWeakTopics.length * 45;

    if (totalRequiredMinutes > totalWeeklyCapacityMinutes) {
      const deficitHours = Math.ceil((totalRequiredMinutes - totalWeeklyCapacityMinutes) / 60);
      setConflictHoursNeeded(deficitHours);
    }

    const generated: StudySession[] = [];
    let dayIdx = 0;

    subjects.forEach((sub, sIdx) => {
      const sessionCount = sub.difficulty === 'Hard' ? 4 : sub.difficulty === 'Medium' ? 3 : 2;
      const chapters = chaptersBySubject.get(sub.name) || [];
      for (let sc = 0; sc < sessionCount; sc++) {
        const assignedDay = activeDays[dayIdx % activeDays.length];
        const ch = chapters[sc];
        const topicLabel =
          sc === sessionCount - 1 && chapters.length > 0
            ? `Revision: ${chapters[0].title}${chapters[1] ? ` & ${chapters[1].title}` : ''}`
            : ch
              ? `Ch. ${ch.no}: ${ch.title} (${ch.topics?.[0] || 'Core'})`
              : sc === sessionCount - 1
                ? `${sub.name} Revision & Practice`
                : `${sub.name} Core Practice (Part ${sc + 1})`;
        generated.push({
          id: `sess_${sIdx}_${sc}_${Date.now()}`,
          day: assignedDay,
          subject: sub.name,
          topic: topicLabel,
          durationMinutes: 45,
          isDone: false,
          isRevision: sc === sessionCount - 1,
        });
        dayIdx++;
      }
    });

    preloadedWeakTopics.forEach((wt, wtIdx) => {
      const assignedDay = activeDays[wtIdx % activeDays.length];
      generated.push({
        id: `wt_${wtIdx}_${Date.now()}`,
        day: assignedDay,
        subject: 'Weak Topic Review',
        topic: wt,
        durationMinutes: 30,
        isDone: false,
        isRevision: true,
      });
    });

    setSessions(generated);
    await persistPlanToFirestore(generated);
    setGenerating(false);
    pushToast('Flexible timetable generated according to your subjects & topics.', 'success');
  };

  const toggleDay = (dayId: string) => {
    const exists = plannerDraft.studyDays.includes(dayId);
    const nextDays = exists
      ? plannerDraft.studyDays.filter((d) => d !== dayId)
      : [...plannerDraft.studyDays, dayId];
    setPlannerDraft({ ...plannerDraft, studyDays: nextDays });
  };

  const toggleSessionDone = (sessionId: string) => {
    const updated = sessions.map((s) => (s.id === sessionId ? { ...s, isDone: !s.isDone } : s));
    setSessions(updated);
    void persistPlanToFirestore(updated);
  };

  const moveSessionDay = (sessionId: string, newDay: string) => {
    const updated = sessions.map((s) => (s.id === sessionId ? { ...s, day: newDay } : s));
    setSessions(updated);
    void persistPlanToFirestore(updated);
    pushToast(`Moved session to ${newDay}`, 'success');
  };

  const deleteSession = (sessionId: string) => {
    const updated = sessions.filter((s) => s.id !== sessionId);
    setSessions(updated);
    void persistPlanToFirestore(updated);
    pushToast('Session removed', 'success');
  };

  const addCustomSession = () => {
    if (!customTopic.trim()) return;
    const newSess: StudySession = {
      id: `custom_${Date.now()}`,
      day: customDay,
      subject: customSubject,
      topic: customTopic.trim(),
      durationMinutes: Number(customDuration) || 45,
      isDone: false,
    };
    const updated = [...sessions, newSess];
    setSessions(updated);
    void persistPlanToFirestore(updated);
    setCustomTopic('');
    setShowAddModal(false);
    pushToast('Custom study task added to timetable', 'success');
  };

  const addSubject = (overrideName?: string) => {
    const rawName = (overrideName ?? newSubName).trim();
    if (!rawName) return;
    if (subjects.length >= 20) {
      pushToast('Maximum of 20 subjects reached for one study plan.', 'info');
      return;
    }
    const name = canonicalizeSubjectName(rawName) || rawName;
    if (subjects.some((s) => s.name.toLowerCase() === name.toLowerCase())) return;
    const updated = [...subjects, { name, difficulty: 'Medium' as const, examDate: newSubExamDate }];
    setSubjects(updated);
    if (!overrideName) setNewSubName('');
    pushToast(`Added ${name} to study plan`, 'success');
  };

  const removeSubject = (subName: string) => {
    const updated = subjects.filter((s) => s.name !== subName);
    setSubjects(updated);
    pushToast(`Removed ${subName}`, 'success');
  };

  const handleExportPdf = () => {
    window.print();
  };

  const handleResolveConflictAction = (actionType: 'hours' | 'days' | 'subject') => {
    if (actionType === 'hours') {
      setPlannerDraft({ ...plannerDraft, dailyHours: Math.min(8, plannerDraft.dailyHours + 2) });
    } else if (actionType === 'days') {
      setPlannerDraft({ ...plannerDraft, studyDays: ['M', 'T', 'W', 'T2', 'F', 'S', 'S2'] });
    } else if (actionType === 'subject' && subjects.length > 1) {
      setSubjects(subjects.slice(0, -1));
    }
    setConflictHoursNeeded(0);
    void generatePlan();
  };

  const todayName = new Date().toLocaleDateString('en-US', { weekday: 'long' });

  useEffect(() => {
    let cancelled = false;
    async function loadPlannerTip() {
      if (sessions.length === 0) {
        setPlannerTip(null);
        return;
      }
      const todayList = sessions.filter((s) => s.day === todayName);
      const targetSessions = (todayList.length > 0 ? todayList : sessions.slice(0, 3)).map((s) => ({
        subject: s.subject,
        minutes: s.durationMinutes,
        type: s.isRevision ? ('revision' as const) : ('study' as const),
      }));

      const todayMs = Date.now();
      const futureDiffs = subjects
        .map((s) => Date.parse(s.examDate))
        .filter((ms) => Number.isFinite(ms))
        .map((ms) => Math.max(0, Math.ceil((ms - todayMs) / 86400000)));
      const daysToNextExam = futureDiffs.length > 0 ? Math.min(...futureDiffs) : null;

      try {
        const res = await apiFetch<{ ok: boolean; data?: { tip: string } }>(
          '/api/ai/planner/tip',
          {
            method: 'POST',
            body: JSON.stringify({ todaySessions: targetSessions, daysToNextExam }),
          },
          uiLanguage,
        );
        if (!cancelled && res.data?.tip) {
          setPlannerTip(res.data.tip);
        }
      } catch {
        // Non-blocking tip
      }
    }
    void loadPlannerTip();
    return () => {
      cancelled = true;
    };
  }, [sessions, subjects, todayName, uiLanguage]);

  return (
    <AppShell>
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-md mb-xl">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
            STUDY PLANNER
          </h1>
          <p className="text-body-md text-on-surface-variant">
            Flexible exam timetable dynamically scheduled around your selected subjects and researched board topics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-sm">
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="min-h-[44px] inline-flex items-center gap-xs rounded-full bg-secondary text-on-secondary px-lg py-xs font-label text-label-lg"
          >
            <span className="material-symbols-outlined" aria-hidden="true">add</span>
            <span>Add Custom Session</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="min-h-[44px] inline-flex items-center gap-xs rounded-full border border-surface-variant bg-surface-container text-on-surface px-lg py-xs font-label text-label-lg hover:border-primary"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              download
            </span>
            <span>Export PDF / Print</span>
          </button>
        </div>
      </section>

      <div className="mb-lg">
        <SyllabusSourceBadge
          boardCode={boardCode}
          grade={grade}
          subject={subjects[0]?.name || 'Physics'}
        />
      </div>

      {errorInfo && <div className="mb-lg"><ErrorBox error={errorInfo} onRetry={() => setErrorInfo(null)} /></div>}

      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-md" role="dialog" aria-modal="true">
          <div className="bg-surface-container border border-surface-variant rounded-xl p-xl max-w-md w-full shadow-lg flex flex-col gap-md">
            <h3 className="font-headline text-title-lg text-on-surface">Add Custom Study Session</h3>
            
            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-sm text-on-surface">Subject</span>
              <select
                value={customSubject}
                onChange={(e) => setCustomSubject(e.target.value)}
                className="rounded-lg border border-surface-variant bg-surface px-md py-sm text-body-md text-on-surface"
              >
                {subjects.map((sub) => (
                  <option key={sub.name} value={sub.name}>{sub.name}</option>
                ))}
                <option value="Weak Topic Review">Weak Topic Review</option>
              </select>
            </label>

            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-sm text-on-surface">Day of Week</span>
              <select
                value={customDay}
                onChange={(e) => setCustomDay(e.target.value)}
                className="rounded-lg border border-surface-variant bg-surface px-md py-sm text-body-md text-on-surface"
              >
                {DAYS_OF_WEEK.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-sm text-on-surface">Topic / Chapter Description</span>
              <input
                type="text"
                value={customTopic}
                onChange={(e) => setCustomTopic(e.target.value)}
                placeholder="e.g. Ch. 3 Numerical Problems"
                className="rounded-lg border border-surface-variant bg-surface px-md py-sm text-body-md text-on-surface"
              />
            </label>

            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-sm text-on-surface">Duration (Minutes)</span>
              <input
                type="number"
                min={15}
                max={180}
                step={15}
                value={customDuration}
                onChange={(e) => setCustomDuration(Number(e.target.value))}
                className="rounded-lg border border-surface-variant bg-surface px-md py-sm text-body-md text-on-surface"
              />
            </label>

            <div className="flex items-center justify-end gap-sm pt-md">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="min-h-[44px] rounded-full border border-surface-variant px-lg py-xs text-on-surface"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={addCustomSession}
                className="min-h-[44px] rounded-full bg-primary text-on-primary px-xl py-xs font-label text-label-lg"
              >
                Add Session
              </button>
            </div>
          </div>
        </div>
      )}

      {conflictHoursNeeded > 0 && (
        <section className="mb-lg rounded-xl bg-secondary/20 border border-secondary p-xl flex flex-col gap-md" role="alert">
          <div className="flex items-start gap-md">
            <span className="w-10 h-10 rounded-full bg-primary text-on-primary inline-flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined" aria-hidden="true">schedule</span>
            </span>
            <div className="flex flex-col gap-xs">
              <h2 className="font-headline text-title-lg text-on-surface">Study Load Conflict</h2>
              <p className="text-body-md text-on-surface-variant">
                You need about {conflictHoursNeeded} more hours per week to cover all your subjects comfortably. Choose a resolution:
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-sm pt-xs">
            <button
              type="button"
              onClick={() => handleResolveConflictAction('hours')}
              className="min-h-[44px] rounded-full bg-primary text-on-primary px-lg py-xs font-label text-label-sm"
            >
              Increase daily hours
            </button>
            <button
              type="button"
              onClick={() => handleResolveConflictAction('days')}
              className="min-h-[44px] rounded-full bg-secondary text-on-secondary px-lg py-xs font-label text-label-sm"
            >
              Add all study days
            </button>
            {subjects.length > 1 && (
              <button
                type="button"
                onClick={() => handleResolveConflictAction('subject')}
                className="min-h-[44px] rounded-full border border-primary text-primary px-lg py-xs font-label text-label-sm"
              >
                Remove one subject
              </button>
            )}
          </div>
        </section>
      )}

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-lg items-start">
        {/* Left: PLAN SETUP */}
        <article className="lg:col-span-5 bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-lg">
          <h2 className="font-label text-label-sm text-on-surface-variant tracking-wider">
            PLAN SETUP &amp; SUBJECTS
          </h2>

          <div className="flex flex-col gap-sm">
            <span className="font-label text-label-lg text-on-surface">Subjects &amp; Exam Dates</span>
            {subjects.length === 0 ? (
              <div className="rounded-lg bg-surface p-md flex items-center justify-between gap-md">
                <span className="text-body-sm text-on-surface-variant">No subjects added yet.</span>
              </div>
            ) : (
              <div className="flex flex-col gap-sm">
                {subjects.map((sub, sIdx) => (
                  <div key={sIdx} className="rounded-lg bg-surface p-md border border-surface-variant flex items-center justify-between gap-md">
                    <div className="flex flex-col gap-xs">
                      <span className="font-headline text-title-md text-on-surface">{sub.name}</span>
                      <span className="text-body-sm text-on-surface-variant">Exam: {sub.examDate}</span>
                    </div>
                    <div className="flex items-center gap-sm">
                      <select
                        value={sub.difficulty}
                        onChange={(e) => {
                          const val = e.target.value as 'Easy' | 'Medium' | 'Hard';
                          setSubjects(subjects.map((item, idx) => (idx === sIdx ? { ...item, difficulty: val } : item)));
                        }}
                        className="rounded-full border border-surface-variant bg-surface-container px-md py-xs text-label-sm text-on-surface focus:outline-none"
                      >
                        <option value="Easy">Easy</option>
                        <option value="Medium">Medium</option>
                        <option value="Hard">Hard</option>
                      </select>
                      {subjects.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeSubject(sub.name)}
                          className="w-8 h-8 rounded-full text-error hover:bg-error/10 flex items-center justify-center"
                          title="Remove subject"
                        >
                          <span className="material-symbols-outlined text-title-sm">close</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Add Subject form */}
            <div className="rounded-lg bg-surface/60 p-md border border-surface-variant flex flex-col gap-sm mt-xs">
              <span className="font-label text-label-sm text-on-surface">Add Another Subject</span>
              {CORE_SUBJECTS.some((cs) => !subjects.some((s) => s.name.toLowerCase() === cs.toLowerCase())) && (
                <select
                  aria-label="Quick add Admin DB syllabus subject"
                  value=""
                  onChange={(e) => {
                    if (e.target.value) {
                      addSubject(e.target.value);
                    }
                  }}
                  className="rounded-lg border border-surface-variant bg-surface px-md py-xs text-body-sm text-on-surface"
                >
                  <option value="">+ Quick pick a board syllabus subject...</option>
                  {CORE_SUBJECTS.filter(
                    (cs) => !subjects.some((s) => s.name.toLowerCase() === cs.toLowerCase()),
                  ).map((cs) => (
                    <option key={cs} value={cs}>
                      {cs} ({boardCode} Class {grade})
                    </option>
                  ))}
                </select>
              )}
              <div className="flex gap-sm">
                <input
                  type="text"
                  value={newSubName}
                  onChange={(e) => setNewSubName(e.target.value)}
                  placeholder="Or type custom subject name"
                  className="rounded-lg border border-surface-variant bg-surface px-md py-xs text-body-sm text-on-surface flex-1"
                />
                <input
                  type="date"
                  value={newSubExamDate}
                  onChange={(e) => setNewSubExamDate(e.target.value)}
                  className="rounded-lg border border-surface-variant bg-surface px-md py-xs text-label-sm text-on-surface"
                />
              </div>
              <button
                type="button"
                onClick={() => addSubject()}
                className="min-h-[38px] rounded-full bg-secondary text-on-secondary px-lg py-xs font-label text-label-sm self-start"
              >
                + Add Subject
              </button>
            </div>
          </div>

          {preloadedWeakTopics.length > 0 && (
            <div className="rounded-lg bg-secondary/20 p-md flex flex-col gap-xs">
              <span className="font-label text-label-sm text-primary">Preloaded Weak Topics from Quiz:</span>
              <div className="flex flex-wrap gap-xs">
                {preloadedWeakTopics.map((wt, wtIdx) => (
                  <span key={wtIdx} className="rounded-full bg-surface px-md py-xs text-label-sm text-on-surface border border-secondary/40">
                    {wt}
                  </span>
                ))}
              </div>
            </div>
          )}

          <label className="flex flex-col gap-xs">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-lg text-on-surface">Daily study hours</span>
              <span className="font-headline text-title-md text-primary tabular-nums">
                {plannerDraft.dailyHours} hrs / day
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={8}
              value={plannerDraft.dailyHours}
              onChange={(e) =>
                setPlannerDraft({ ...plannerDraft, dailyHours: Number(e.target.value) })
              }
              className="w-full accent-primary cursor-pointer"
            />
          </label>

          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-lg text-on-surface">Study days</span>
            <div className="flex flex-wrap gap-xs">
              {DAY_CHIPS.map((d) => {
                const active = plannerDraft.studyDays.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleDay(d.id)}
                    className={`min-h-[44px] px-md py-xs rounded-full font-label text-label-lg transition-colors ${
                      active
                        ? 'bg-primary text-on-primary'
                        : 'border border-surface-variant bg-surface text-on-surface-variant hover:border-primary'
                    }`}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            disabled={generating}
            onClick={() => void generatePlan()}
            className="min-h-[44px] w-full rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg hover:bg-primary/90 disabled:opacity-60"
          >
            {generating ? 'Scheduling selected topics...' : 'Generate flexible plan'}
          </button>
        </article>

        {/* Right: THIS WEEK Timetable Grid */}
        <article className="lg:col-span-7 bg-primary text-on-primary rounded-xl p-xl sm:p-2xl shadow-sm flex flex-col justify-between gap-xl min-h-[450px]">
          <div className="flex items-center justify-between gap-md">
            <h2 className="font-label text-label-sm text-secondary tracking-wider">THIS WEEK TIMETABLE</h2>
            <div className="flex items-center gap-xs">
              <button
                type="button"
                disabled={generating}
                onClick={() => void generatePlan()}
                className="min-h-[44px] rounded-full border border-secondary/40 text-on-primary px-md py-xs font-label text-label-sm hover:border-accent disabled:opacity-60"
              >
                {generating ? 'Updating...' : 'Regenerate'}
              </button>
            </div>
          </div>

          {plannerTip && sessions.length > 0 && (
            <div className="rounded-lg bg-on-primary/10 border border-secondary/30 px-md py-sm text-body-sm text-on-primary">
              <span className="font-label text-label-sm text-accent uppercase mr-xs">Today&apos;s tip:</span>
              <span>{plannerTip}</span>
            </div>
          )}

          {sessions.length === 0 ? (
            <div className="flex flex-col items-center text-center gap-md py-2xl my-auto">
              <span className="w-12 h-12 rounded-full bg-secondary/20 text-accent inline-flex items-center justify-center">
                <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                  calendar_month
                </span>
              </span>
              <p className="font-headline text-title-lg text-on-primary">No study sessions generated yet.</p>
              <p className="text-body-sm text-on-dark-muted max-w-sm">
                Click "Generate flexible plan" to schedule sessions according to your selected subjects and topics.
              </p>
              <button
                type="button"
                disabled={generating}
                onClick={() => void generatePlan()}
                className="min-h-[44px] rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg disabled:opacity-60"
              >
                {generating ? 'Generating...' : 'Generate flexible plan'}
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-lg my-auto">
              {DAYS_OF_WEEK.map((dayName) => {
                const daySessions = sessions.filter((s) => s.day === dayName);
                const isToday = dayName === todayName;

                return (
                  <div
                    key={dayName}
                    className={`rounded-lg p-md border ${
                      isToday
                        ? 'bg-surface-container text-on-surface border-accent'
                        : 'bg-primary/40 border-secondary/30 text-on-primary'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-sm">
                      <span className="font-headline text-title-md flex items-center gap-sm">
                        {dayName}
                        {isToday && (
                          <span className="rounded-full bg-accent text-on-accent px-sm py-xs font-label text-label-sm">
                            Today
                          </span>
                        )}
                      </span>
                      <span className="text-body-sm opacity-80">{daySessions.length} sessions</span>
                    </div>

                    {daySessions.length === 0 ? (
                      <p className="text-body-sm opacity-60 italic">Rest day / No sessions scheduled.</p>
                    ) : (
                      <div className="flex flex-col gap-sm">
                        {daySessions.map((sess) => (
                          <div
                            key={sess.id}
                            className={`rounded-md p-md flex items-center justify-between gap-md border ${
                              sess.isDone
                                ? 'bg-accent/20 border-accent line-through opacity-75'
                                : isToday
                                  ? 'bg-surface border-surface-variant text-on-surface'
                                  : 'bg-primary border-secondary/40 text-on-primary'
                            }`}
                          >
                            <div className="flex items-center gap-md">
                              <input
                                type="checkbox"
                                checked={sess.isDone}
                                onChange={() => toggleSessionDone(sess.id)}
                                className="w-5 h-5 rounded accent-accent cursor-pointer"
                              />
                              <div className="flex flex-col gap-xs">
                                <span className="font-headline text-title-md">{sess.subject}</span>
                                <span className="text-body-sm opacity-90">{sess.topic} ({sess.durationMinutes} mins)</span>
                              </div>
                            </div>
                            
                            <div className="flex items-center gap-xs">
                              {/* Move day dropdown */}
                              <select
                                value={sess.day}
                                onChange={(e) => moveSessionDay(sess.id, e.target.value)}
                                className="rounded-full bg-surface-container text-on-surface border border-surface-variant px-sm py-xs text-label-sm"
                                title="Move to another day"
                              >
                                {DAYS_OF_WEEK.map((d) => (
                                  <option key={d} value={d}>{d.slice(0, 3)}</option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => deleteSession(sess.id)}
                                className="w-8 h-8 rounded-full text-error hover:bg-error/10 flex items-center justify-center"
                                title="Delete session"
                              >
                                <span className="material-symbols-outlined text-title-sm">delete</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <p className="text-body-sm text-on-dark-muted text-center pt-md border-t border-secondary/30">
            A study plan is flexible — reschedule or add sessions anytime.
          </p>
        </article>
      </section>
    </AppShell>
  );
}
