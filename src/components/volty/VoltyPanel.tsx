import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CORE_SUBJECTS } from '../../config/constants';
import { buildAppError, type AppErrorInfo } from '../../config/errors';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { ApiClientError, apiFetch } from '../../services/api';
import { fetchUserMaterials, type MaterialRecord } from '../../services/materialService';
import { topK, type RetrievedChunk } from '../../services/retrievalService';
import { fetchSyllabusFromAdminDb } from '../../services/syllabusDbService';
import { useAppStore } from '../../store/AppStoreContext';
import { ErrorBox } from '../shared/ErrorBox';
import { VoltySvg } from './VoltySvg';

interface ChatMessage {
  id: string;
  sender: 'student' | 'volty';
  text: string;
  isUrdu?: boolean;
  sources?: Array<{ materialTitle: string; page: number }>;
  followUp?: string;
  notFound?: boolean;
  canContinue?: boolean;
}

export function VoltyPanel() {
  const {
    voltyOpen,
    setVoltyOpen,
    voltyMood,
    setVoltyMood,
    voltyContextLabel,
    voltyJourneyContext,
    pushToast,
    recordError,
  } = useAppStore();
  const { user, profile } = useAuth();
  const { t, uiLanguage } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();

  const isJourneyMode = location.pathname.includes('/journey/play') || Boolean(voltyJourneyContext);

  const [input, setInput] = useState('');
  const [replyInUrdu, setReplyInUrdu] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [listening, setListening] = useState(false);
  const [hintLevel, setHintLevel] = useState<1 | 2 | 3>(1);
  const [materials, setMaterials] = useState<MaterialRecord[]>([]);
  const [errorInfo, setErrorInfo] = useState<AppErrorInfo | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const messageTimestampsRef = useRef<number[]>([]);

  // Local chat storage key per user
  const chatStorageKey = user?.uid ? `edumind_volty_chat_${user.uid}` : 'edumind_volty_chat_guest';
  const loadedChatKeyRef = useRef<string>('');

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const raw = localStorage.getItem(chatStorageKey);
      loadedChatKeyRef.current = chatStorageKey;
      if (raw) {
        const parsed = JSON.parse(raw) as ChatMessage[];
        if (Array.isArray(parsed)) return parsed.slice(-20);
      }
    } catch {
      // ignore
    }
    return [];
  });

  // Re-hydrate chat history safely whenever user auth resolves/changes
  useEffect(() => {
    if (loadedChatKeyRef.current === chatStorageKey) return;
    loadedChatKeyRef.current = chatStorageKey;
    try {
      const raw = localStorage.getItem(chatStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as ChatMessage[];
        if (Array.isArray(parsed)) {
          setMessages(parsed.slice(-20));
          return;
        }
      }
    } catch {
      // ignore
    }
    setMessages([]);
  }, [chatStorageKey]);

  // On open, greeting wave
  useEffect(() => {
    if (voltyOpen) {
      setVoltyMood('wave');
      const timer = setTimeout(() => {
        setVoltyMood('idle');
      }, 1200);
      return () => clearTimeout(timer);
    }
  }, [voltyOpen, setVoltyMood]);

  // Load & refresh materials whenever panel opens in Mode A
  useEffect(() => {
    if (!user?.uid || isJourneyMode || !voltyOpen) return;
    void fetchUserMaterials(user.uid)
      .then((mats) => setMaterials(mats.filter((m) => m.status === 'ready')))
      .catch(() => undefined);
  }, [user?.uid, isJourneyMode, voltyOpen]);

  // Persist last 20 messages once hydrated for active key
  useEffect(() => {
    if (loadedChatKeyRef.current !== chatStorageKey) return;
    try {
      localStorage.setItem(chatStorageKey, JSON.stringify(messages.slice(-20)));
    } catch {
      // ignore
    }
  }, [messages, chatStorageKey]);

  if (!voltyOpen) return null;

  const handleClose = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    window.speechSynthesis?.cancel();
    setVoltyMood('idle');
    setVoltyOpen(false);
  };

  const handleClearChat = () => {
    setMessages([]);
    localStorage.removeItem(chatStorageKey);
    pushToast('Chat cleared', 'info');
  };

  const handleStop = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setThinking(false);
    setVoltyMood('idle');
  };

  const checkRateLimit = (): boolean => {
    const now = Date.now();
    messageTimestampsRef.current = messageTimestampsRef.current.filter((t) => now - t < 60000);
    if (messageTimestampsRef.current.length >= 20) {
      const err = buildAppError('E-AI-001', uiLanguage);
      setErrorInfo(err);
      recordError(err);
      return false;
    }
    messageTimestampsRef.current.push(now);
    return true;
  };

  const handleSpeak = (text: string, isUrduText?: boolean) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      pushToast('Audio playback is not supported in this browser.', 'info');
      return;
    }
    window.speechSynthesis.cancel();

    const voices = window.speechSynthesis.getVoices();
    const isUr = Boolean(isUrduText || replyInUrdu);
    const urVoice = isUr ? voices.find((v) => v.lang.toLowerCase().includes('ur')) : undefined;

    if (isUr && !urVoice && voices.length > 0) {
      pushToast('Urdu TTS voice is unavailable on this device.', 'info');
    }

    const utterance = new SpeechSynthesisUtterance(text);
    if (urVoice) {
      utterance.voice = urVoice;
      utterance.lang = urVoice.lang;
    } else {
      utterance.lang = isUr ? 'ur-PK' : 'en-US';
    }

    utterance.onstart = () => setVoltyMood('talk');
    utterance.onend = () => setVoltyMood('idle');
    utterance.onerror = () => setVoltyMood('idle');

    window.speechSynthesis.speak(utterance);
  };

  const handleMicClick = async () => {
    setErrorInfo(null);

    if (listening && mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
      return;
    }

    const SpeechRecognition =
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (SpeechRecognition) {
      try {
        const recognition = new SpeechRecognition();
        recognition.lang = replyInUrdu ? 'ur-PK' : 'en-US';
        recognition.interimResults = false;
        recognition.maxAlternatives = 1;

        setListening(true);
        setVoltyMood('talk');

        recognition.onresult = (event: SpeechRecognitionEvent) => {
          const transcript = event.results[0]?.[0]?.transcript || '';
          if (transcript) setInput(transcript);
          setListening(false);
          setVoltyMood('idle');
        };

        recognition.onerror = (event: { error?: string }) => {
          setListening(false);
          setVoltyMood('idle');
          pushToast(
            event.error === 'not-allowed'
              ? 'Microphone permission denied. Type your question instead.'
              : 'Could not hear speech clearly. Please try again.',
            'info',
          );
        };

        recognition.onend = () => {
          setListening(false);
          setVoltyMood('idle');
        };

        recognition.start();
        return;
      } catch {
        setListening(false);
      }
    }

    // Fallback: record short audio snippet and transcribe via Gemini server endpoint
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      pushToast('Voice input is not supported in this browser. Type your question below.', 'info');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      const audioChunks: Blob[] = [];

      setListening(true);
      setVoltyMood('talk');

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunks.push(e.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop());
        setListening(false);
        setVoltyMood('idle');
        mediaRecorderRef.current = null;
        if (audioChunks.length === 0) return;

        try {
          const blob = new Blob(audioChunks, { type: recorder.mimeType || 'audio/webm' });
          const buffer = await blob.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          let binary = '';
          for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          const audioBase64 = btoa(binary);
          const trRes = await apiFetch<{ ok: boolean; data?: { transcript?: string } }>(
            '/api/ai/volty/transcribe',
            {
              method: 'POST',
              body: JSON.stringify({ audioBase64, mimeType: blob.type || 'audio/webm' }),
            },
            uiLanguage,
          );
          if (trRes.data?.transcript) {
            setInput(trRes.data.transcript);
          } else {
            pushToast('Could not catch speech clearly. Please try again.', 'info');
          }
        } catch {
          pushToast('Voice transcription unavailable right now. Type your question below.', 'info');
        }
      };

      recorder.start();
      setTimeout(() => {
        if (recorder.state === 'recording') {
          recorder.stop();
        }
      }, 6000);
    } catch {
      setListening(false);
      setVoltyMood('idle');
      pushToast('Allow microphone access or type your question in the text box.', 'info');
    }
  };

  const handleChipAction = async (chipPrompt: string) => {
    if (isJourneyMode) {
      if (chipPrompt === 'Hint') {
        const current = hintLevel;
        const nextLevel = (current >= 3 ? 1 : current + 1) as 1 | 2 | 3;
        setHintLevel(nextLevel);
        await sendJourneyAction('hint', current);
      } else if (chipPrompt === 'Step by step') {
        await sendJourneyAction('step_by_step');
      } else if (chipPrompt === 'Explain in Urdu') {
        await sendJourneyAction('explain_urdu');
      } else if (chipPrompt === 'Show solution') {
        if (!voltyJourneyContext?.answered) {
          setMessages((prev) => [
            ...prev,
            {
              id: `v-${Date.now()}`,
              sender: 'volty',
              text: 'Please submit an answer first before viewing the solution.',
            },
          ]);
          return;
        }
        await sendJourneyAction('show_solution');
      } else if (chipPrompt === "I don't understand") {
        await sendJourneyAction('not_understood');
      }
    } else {
      setInput(chipPrompt);
    }
  };

  const sendJourneyAction = async (
    action: 'hint' | 'step_by_step' | 'explain_urdu' | 'show_solution' | 'not_understood',
    currentHintLevel = hintLevel,
  ) => {
    if (!voltyJourneyContext || thinking) return;
    if (!checkRateLimit()) return;

    setThinking(true);
    setVoltyMood('think');
    setErrorInfo(null);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const data = await apiFetch<{
        ok: boolean;
        data?: { reply: string; mascotMood: 'talk' | 'happy' | 'idle' };
      }>(
        '/api/ai/volty/journey-helper',
        {
          method: 'POST',
          body: JSON.stringify({
            action,
            hintLevel: currentHintLevel,
            questionStem: voltyJourneyContext.questionStem,
            options: voltyJourneyContext.options,
            topic: voltyJourneyContext.topic,
            answered: Boolean(voltyJourneyContext.answered),
            storedExplanation: voltyJourneyContext.storedExplanation,
            correctIndex: voltyJourneyContext.correctIndex,
            language: replyInUrdu ? 'ur' : 'en',
          }),
          signal: controller.signal,
        },
        uiLanguage,
      );

      if (!data.data) {
        throw new ApiClientError(buildAppError('E-CHAT-001', uiLanguage));
      }

      const { reply, mascotMood } = data.data;
      setMessages((prev) => [
        ...prev,
        {
          id: `v-${Date.now()}`,
          sender: 'volty',
          text: reply,
          isUrdu: replyInUrdu || action === 'explain_urdu',
        },
      ]);

      setVoltyMood(mascotMood || 'talk');
      setTimeout(() => setVoltyMood('idle'), 1500);
    } catch (err: unknown) {
      if ((err as Error).name !== 'AbortError') {
        const appErr = err instanceof ApiClientError ? err.info : buildAppError('E-CHAT-001', uiLanguage);
        setErrorInfo(appErr);
        recordError(appErr);
        setVoltyMood('sad');
      }
    } finally {
      setThinking(false);
      abortControllerRef.current = null;
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanText = input.trim();
    if (!cleanText || thinking) return;
    if (!checkRateLimit()) return;

    setErrorInfo(null);
    setInput('');

    const studentMsg: ChatMessage = {
      id: `s-${Date.now()}`,
      sender: 'student',
      text: cleanText,
    };
    setMessages((prev) => [...prev, studentMsg]);

    setThinking(true);
    setVoltyMood('think');

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      if (isJourneyMode && voltyJourneyContext) {
        // Mode B: Journey Helper
        const data = await apiFetch<{
          ok: boolean;
          data?: { reply: string };
        }>(
          '/api/ai/volty/journey-helper',
          {
            method: 'POST',
            body: JSON.stringify({
              action: 'message',
              message: cleanText,
              questionStem: voltyJourneyContext.questionStem,
              options: voltyJourneyContext.options,
              topic: voltyJourneyContext.topic,
              answered: Boolean(voltyJourneyContext.answered),
              storedExplanation: voltyJourneyContext.storedExplanation,
              correctIndex: voltyJourneyContext.correctIndex,
              language: replyInUrdu ? 'ur' : 'en',
            }),
            signal: controller.signal,
          },
          uiLanguage,
        );

        if (!data.data) throw new ApiClientError(buildAppError('E-CHAT-001', uiLanguage));

        setMessages((prev) => [
          ...prev,
          {
            id: `v-${Date.now()}`,
            sender: 'volty',
            text: data.data!.reply,
            isUrdu: replyInUrdu,
          },
        ]);
        setVoltyMood('talk');
        setTimeout(() => setVoltyMood('idle'), 1500);
      } else {
        // Mode A: Study Assistant (search uploaded materials first, then Admin DB syllabus for user's board/class)
        const activeMaterialId = profile?.activeMaterialId || (materials[0]?.id ?? '');
        const targetMaterialIds = activeMaterialId
          ? Array.from(new Set([activeMaterialId, ...materials.map((m) => m.id)]))
          : materials.map((m) => m.id);

        let retrieved: RetrievedChunk[] = [];
        if (targetMaterialIds.length > 0) {
          retrieved = await topK(
            cleanText,
            targetMaterialIds,
            6,
            replyInUrdu ? 'ur' : 'en',
          );
        }

        let chunksForServer: Array<{
          chunkId: string;
          materialTitle: string;
          page: number;
          heading: string;
          text: string;
          score: number;
        }> = [];
        let bestSimilarity = 0;

        if (retrieved.length > 0) {
          chunksForServer = retrieved.map((r) => {
            const mat = materials.find((m) => m.id === r.materialId);
            return {
              chunkId: r.chunkId,
              materialTitle: mat?.title || 'Study Material',
              page: r.page,
              heading: r.heading,
              text: r.text,
              score: r.score,
            };
          });
          bestSimilarity = retrieved.reduce((max, r) => Math.max(max, r.score), 0);
        } else {
          // Ground answers in Admin DB Board/Class syllabus when no PDF is uploaded or matched
          const boardCode = profile?.board || 'FBISE';
          const grade = profile?.grade || '9';
          const candidateSubjects = Array.from(
            new Set([
              ...(profile?.subjects || []),
              ...CORE_SUBJECTS.slice(0, 6),
            ]),
          ).slice(0, 6);

          const lowerQ = cleanText.toLowerCase();
          const matchedSubject = candidateSubjects.find((s) =>
            lowerQ.includes(s.toLowerCase()),
          );
          const subjectsToCheck = matchedSubject ? [matchedSubject] : candidateSubjects.slice(0, 3);

          const queryWords = lowerQ
            .replace(/[^a-z0-9\s]+/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 3);
          const isBroadStudyPrompt = /summar|formula|defini|chapter|topic|syllabus|explain|help/i.test(lowerQ);

          const syllabusMatches: typeof chunksForServer = [];
          for (const subj of subjectsToCheck) {
            try {
              const syl = await fetchSyllabusFromAdminDb(boardCode, grade, subj);
              for (const ch of syl.chapters) {
                const bodyText = `${ch.title}. Topics: ${(ch.topics || []).join(', ')}.`;
                const haystack = `${subj} ${bodyText}`.toLowerCase();
                const hitCount = queryWords.filter((w) => haystack.includes(w)).length;
                if (hitCount > 0 || (isBroadStudyPrompt && syllabusMatches.length < 4)) {
                  const score = hitCount > 0 ? Math.min(0.88, 0.45 + hitCount * 0.14) : 0.42;
                  syllabusMatches.push({
                    chunkId: `syl_${syl.id}_ch${ch.no}`,
                    materialTitle: `${syl.board} Class ${syl.class} ${syl.subject} Syllabus`,
                    page: ch.no,
                    heading: ch.title,
                    text: bodyText,
                    score,
                  });
                }
              }
            } catch {
              // ignore individual subject failure
            }
          }

          syllabusMatches.sort((a, b) => b.score - a.score);
          chunksForServer = syllabusMatches.slice(0, 6);
          bestSimilarity = chunksForServer.reduce((max, c) => Math.max(max, c.score), 0);
        }

        if (chunksForServer.length === 0) {
          setMessages((prev) => [
            ...prev,
            {
              id: `v-${Date.now()}`,
              sender: 'volty',
              text:
                targetMaterialIds.length === 0
                  ? 'I could not match that to your board syllabus yet. Upload your PDF in Notes Maker or mention a chapter/subject name.'
                  : 'I could not find this in your uploaded material or board syllabus.',
              notFound: true,
            },
          ]);
          setThinking(false);
          setVoltyMood('idle');
          return;
        }

        // Send last 6 turns
        const historyForServer = messages.slice(-6).map((m) => ({
          role: m.sender === 'student' ? ('user' as const) : ('assistant' as const),
          text: m.text,
        }));

        const data = await apiFetch<{
          ok: boolean;
          data?: {
            reply: string;
            sources?: Array<{ materialTitle: string; page: number }>;
            followUp?: string;
            notFound?: boolean;
          };
        }>(
          '/api/ai/volty/study-assistant',
          {
            method: 'POST',
            body: JSON.stringify({
              message: cleanText,
              history: historyForServer,
              chunks: chunksForServer,
              bestSimilarity,
              language: replyInUrdu ? 'ur' : 'en',
            }),
            signal: controller.signal,
          },
          uiLanguage,
        );

        if (!data.data) throw new ApiClientError(buildAppError('E-CHAT-001', uiLanguage));

        setMessages((prev) => [
          ...prev,
          {
            id: `v-${Date.now()}`,
            sender: 'volty',
            text: data.data!.reply,
            isUrdu: replyInUrdu,
            sources: data.data!.sources,
            followUp: data.data!.followUp || '',
            notFound: data.data!.notFound,
          },
        ]);
        setVoltyMood('talk');
        setTimeout(() => setVoltyMood('idle'), 1500);
      }
    } catch (err: unknown) {
      if ((err as Error).name !== 'AbortError') {
        const appErr = err instanceof ApiClientError ? err.info : buildAppError('E-CHAT-001', uiLanguage);
        setErrorInfo(appErr);
        recordError(appErr);
        setVoltyMood('sad');
      }
    } finally {
      setThinking(false);
      abortControllerRef.current = null;
    }
  };

  const contextTitle = isJourneyMode
    ? `Level ${voltyJourneyContext?.levelNumber || 1}, Q ${voltyJourneyContext?.questionNumber || 1}`
    : materials.find((m) => m.id === profile?.activeMaterialId)?.title || materials[0]?.title || 'Study Assistant';

  const panelBody = (
    <>
      {/* Header */}
      <div className="px-lg pt-lg pb-md border-b border-surface-variant flex flex-col gap-xs shrink-0">
        <div className="flex items-center justify-between gap-sm">
          <div className="flex items-center gap-sm min-w-0">
            <div className={thinking ? 'volty-think shrink-0' : 'shrink-0'}>
              <VoltySvg mood={thinking ? 'think' : voltyMood} size={44} />
            </div>
            <div className="flex flex-col min-w-0">
              <h2 className="font-headline text-title-lg text-on-surface truncate">
                {isJourneyMode ? 'VOLTY Journey Helper' : 'VOLTY Study Assistant'}
              </h2>
              <span className="text-body-sm text-on-surface-variant truncate">
                {contextTitle}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-xs shrink-0">
            <button
              type="button"
              onClick={handleClearChat}
              title="Clear chat history"
              className="touch-target rounded-full border border-surface-variant bg-surface-container text-on-surface-variant inline-flex items-center justify-center hover:text-on-surface"
            >
              <span className="material-symbols-outlined text-title-md">delete_sweep</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close VOLTY panel"
              className="touch-target rounded-full border border-surface-variant bg-surface-container text-on-surface inline-flex items-center justify-center transition-colors hover:border-primary"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M6 6L18 18M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* Error alert if any */}
      {errorInfo && (
        <div className="mx-md mt-sm">
          <ErrorBox error={errorInfo} onRetry={() => setErrorInfo(null)} retryLabel="Dismiss" />
        </div>
      )}

      {/* Message Thread */}
      <div className="flex-1 overflow-y-auto px-lg py-lg flex flex-col gap-md bg-surface/50">
        {messages.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-sm py-xl my-auto">
            <span className="w-12 h-12 rounded-full bg-secondary/20 text-primary inline-flex items-center justify-center">
              <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                chat_bubble_outline
              </span>
            </span>
            <p className="font-headline text-title-md text-on-surface">
              {isJourneyMode ? 'Need a hint on this question?' : 'Ask anything from your chapters'}
            </p>
            <p className="text-body-sm text-on-surface-variant max-w-xs">
              {isJourneyMode
                ? 'I will provide progressive hints, step-by-step guidance, or an Urdu explanation.'
                : 'I search only your uploaded study materials and cite exact page sources.'}
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.sender === 'student' ? 'items-end' : 'items-start'}`}
            >
              <div
                dir={msg.isUrdu ? 'rtl' : undefined}
                lang={msg.isUrdu ? 'ur' : undefined}
                className={`max-w-[85%] rounded-xl px-md py-sm shadow-sm flex flex-col gap-xs ${
                  msg.sender === 'student'
                    ? 'rounded-tr-sm bg-primary text-on-primary'
                    : 'rounded-tl-sm bg-surface-container border border-surface-variant text-on-surface'
                }`}
              >
                <p className={msg.isUrdu ? 'font-urdu text-urdu-md leading-[2.2]' : 'text-body-sm'}>
                  {msg.text}
                </p>

                {msg.sources && msg.sources.length > 0 && (
                  <div className="pt-xs border-t border-surface-variant/40 flex flex-wrap gap-xs text-label-sm text-on-surface-variant" dir="ltr">
                    <span className="font-bold">Sources:</span>
                    {msg.sources.map((s, sIdx) => (
                      <span key={sIdx} className="rounded-full bg-surface px-sm py-xs border border-surface-variant">
                        {s.materialTitle} (p. {s.page})
                      </span>
                    ))}
                  </div>
                )}

                {msg.followUp && !msg.notFound && (
                  <div className="pt-xs" dir="ltr">
                    <button
                      type="button"
                      onClick={() => setInput(msg.followUp || '')}
                      className="rounded-lg border border-secondary/40 bg-secondary/10 px-sm py-xs text-left text-label-sm text-on-surface hover:border-primary"
                    >
                      Ask next: {msg.followUp}
                    </button>
                  </div>
                )}

                {msg.notFound && (
                  <div className="pt-xs flex flex-wrap gap-xs" dir="ltr">
                    <button
                      type="button"
                      onClick={() => navigate('/notes')}
                      className="rounded-full bg-accent text-on-accent px-md py-xs font-label text-label-sm"
                    >
                      Upload material
                    </button>
                    <button
                      type="button"
                      onClick={() => setInput('')}
                      className="rounded-full border border-surface-variant bg-surface text-on-surface px-md py-xs font-label text-label-sm"
                    >
                      Rephrase
                    </button>
                  </div>
                )}
              </div>

              {msg.sender === 'volty' && (
                <button
                  type="button"
                  onClick={() => handleSpeak(msg.text, msg.isUrdu)}
                  className="text-on-surface-variant hover:text-primary mt-xs text-label-sm inline-flex items-center gap-xs"
                >
                  <span className="material-symbols-outlined text-title-sm">volume_up</span>
                  <span>Listen</span>
                </button>
              )}
            </div>
          ))
        )}

        {thinking && (
          <div className="flex items-center justify-between gap-md p-sm rounded-lg bg-surface-container border border-surface-variant">
            <div className="flex items-center gap-xs text-label-sm text-on-surface-variant">
              <span className="w-2 h-2 rounded-full bg-secondary anim-dot-1" />
              <span className="w-2 h-2 rounded-full bg-secondary anim-dot-2" />
              <span className="w-2 h-2 rounded-full bg-accent anim-dot-3" />
              <span>VOLTY is thinking...</span>
            </div>
            <button
              type="button"
              onClick={handleStop}
              className="rounded-full border border-error text-error px-md py-xs text-label-sm font-label hover:bg-error/10"
            >
              Stop
            </button>
          </div>
        )}
      </div>

      {/* Footer controls & input */}
      <div className="px-lg py-md border-t border-surface-variant bg-surface-container flex flex-col gap-sm shrink-0">
        {/* Chips for Journey Mode or Study Assistant */}
        <div className="no-scrollbar overflow-x-auto flex items-center gap-xs whitespace-nowrap">
          {isJourneyMode ? (
            <>
              <button
                type="button"
                onClick={() => void handleChipAction('Hint')}
                className="shrink-0 min-h-[44px] rounded-full border border-surface-variant bg-surface text-on-surface px-md py-xs font-label text-label-sm hover:border-primary"
              >
                Hint ({hintLevel}/3)
              </button>
              <button
                type="button"
                onClick={() => void handleChipAction('Step by step')}
                className="shrink-0 min-h-[44px] rounded-full border border-surface-variant bg-surface text-on-surface px-md py-xs font-label text-label-sm hover:border-primary"
              >
                Step by step
              </button>
              <button
                type="button"
                onClick={() => void handleChipAction('Explain in Urdu')}
                className="shrink-0 min-h-[44px] rounded-full border border-surface-variant bg-surface text-on-surface px-md py-xs font-label text-label-sm hover:border-primary"
              >
                Explain in Urdu
              </button>
              <button
                type="button"
                disabled={!voltyJourneyContext?.answered}
                title={
                  voltyJourneyContext?.answered
                    ? 'Show full solution'
                    : 'Answer the question first to unlock Show solution'
                }
                onClick={() => void handleChipAction('Show solution')}
                className="shrink-0 min-h-[44px] rounded-full border border-surface-variant bg-surface text-on-surface px-md py-xs font-label text-label-sm hover:border-primary disabled:opacity-45 disabled:cursor-not-allowed"
              >
                Show solution
              </button>
              <button
                type="button"
                onClick={() => void handleChipAction("I don't understand")}
                className="shrink-0 min-h-[44px] rounded-full border border-surface-variant bg-surface text-on-surface px-md py-xs font-label text-label-sm hover:border-primary"
              >
                I don't understand
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleChipAction('Summarize the main points')}
                className="shrink-0 min-h-[44px] rounded-full border border-surface-variant bg-surface text-on-surface px-md py-xs font-label text-label-sm hover:border-primary"
              >
                Summarize main points
              </button>
              <button
                type="button"
                onClick={() => handleChipAction('Explain formulas in this chapter')}
                className="shrink-0 min-h-[44px] rounded-full border border-surface-variant bg-surface text-on-surface px-md py-xs font-label text-label-sm hover:border-primary"
              >
                Formulas
              </button>
              <button
                type="button"
                onClick={() => handleChipAction('What are the key definitions?')}
                className="shrink-0 min-h-[44px] rounded-full border border-surface-variant bg-surface text-on-surface px-md py-xs font-label text-label-sm hover:border-primary"
              >
                Key definitions
              </button>
            </>
          )}
        </div>

        {/* Input Bar */}
        <form onSubmit={handleSubmit} className="flex items-center gap-xs">
          <button
            type="button"
            onClick={() => setReplyInUrdu((prev) => !prev)}
            aria-label="Toggle language between English and Urdu"
            className={`shrink-0 min-h-[44px] rounded-full border px-sm py-sm font-label text-label-sm transition-colors ${
              replyInUrdu
                ? 'border-secondary bg-secondary text-on-secondary'
                : 'border-surface-variant bg-surface text-on-surface hover:border-primary'
            }`}
          >
            EN / اردو
          </button>

          <button
            type="button"
            onClick={handleMicClick}
            aria-label="Voice input"
            className={`touch-target rounded-full border inline-flex items-center justify-center shrink-0 transition-colors ${
              listening
                ? 'bg-error text-on-error border-error animate-pulse'
                : 'border-surface-variant bg-surface text-on-surface hover:border-primary'
            }`}
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              {listening ? 'hearing' : 'mic'}
            </span>
          </button>

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={listening ? 'Listening...' : t.volty.inputPlaceholder}
            aria-label={t.volty.inputPlaceholder}
            className="flex-1 min-w-0 min-h-[44px] rounded-full border border-surface-variant bg-surface px-md py-sm text-body-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-secondary/40 focus:outline-none"
          />

          <button
            type="submit"
            disabled={thinking || !input.trim()}
            aria-label="Send message"
            className="touch-target rounded-full bg-primary text-on-primary inline-flex items-center justify-center shrink-0 transition-transform hover:scale-105 active:scale-95 disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              arrow_upward
            </span>
          </button>
        </form>
      </div>
    </>
  );

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-primary/45"
        onClick={handleClose}
        aria-hidden="true"
      />

      {/* Desktop Right Drawer */}
      <aside
        aria-label="VOLTY AI Tutor"
        role="dialog"
        aria-modal="true"
        className="hidden md:flex drawer-enter fixed inset-y-0 right-0 z-50 bg-surface-container border-l border-surface-variant shadow-xl flex-col w-[440px] max-w-full"
      >
        {panelBody}
      </aside>

      {/* Mobile Bottom Sheet */}
      <aside
        aria-label="VOLTY AI Tutor"
        role="dialog"
        aria-modal="true"
        className="flex md:hidden sheet-enter fixed inset-x-0 bottom-0 z-50 bg-surface-container border-t border-surface-variant rounded-t-xl shadow-2xl flex-col h-[82vh] max-h-[700px]"
      >
        <div className="pt-sm pb-xs flex justify-center shrink-0">
          <span className="w-10 h-1 rounded-full bg-surface-variant" aria-hidden="true" />
        </div>
        {panelBody}
      </aside>
    </>
  );
}
