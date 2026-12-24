'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  }
}

function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/#+\s*/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/₹/g, 'rupees ')
    .replace(/\bETA\b/g, 'estimated time')
    .replace(/\bmin\b/gi, 'minutes')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectSpeechLang(text: string, fallbackLang: string): string {
  if (/[\u0900-\u097F]/.test(text)) {
    return 'hi-IN';
  }
  const hinglishHits = text.match(
    /\b(hai|hain|kar|karoon|karo|kya|mein|aapka|aapke|taiyar|ke andar|nahi|nahin|bina|haan|chahiye|diya|hoon|doon)\b/gi,
  );
  if (hinglishHits && hinglishHits.length >= 2) {
    return 'hi-IN';
  }
  return fallbackLang;
}

export interface UseVoiceOptions {
  onTranscript: (transcript: string) => void;
  lang?: string;
}

export interface UseVoiceResult {
  sttSupported: boolean;
  ttsSupported: boolean;
  listening: boolean;
  muted: boolean;
  voiceError: string | null;
  startListening: () => void;
  stopListening: () => void;
  toggleMute: () => void;
  speak: (text: string) => void;
  stopSpeaking: () => void;
}

/**
 * Browser-only Web Speech API hook for microphone input (STT) and spoken replies (TTS).
 * Never auto-sends transcripts: callers display the transcript for review before sending.
 */
export function useVoice({ onTranscript, lang = 'en-IN' }: UseVoiceOptions): UseVoiceResult {
  const [sttSupported, setSttSupported] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [muted, setMuted] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setSttSupported(Boolean(window.SpeechRecognition || window.webkitSpeechRecognition));
    setTtsSupported(Boolean('speechSynthesis' in window && window.speechSynthesis));

    return () => {
      recognitionRef.current?.abort();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const speak = useCallback(
    (text: string) => {
      if (muted || !ttsSupported || typeof window === 'undefined') return;
      const cleaned = stripMarkdownForSpeech(text);
      if (!cleaned) return;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(cleaned);
      const targetLang = detectSpeechLang(cleaned, lang);
      utterance.lang = targetLang;
      utterance.rate = targetLang === 'hi-IN' ? 0.95 : 1.0;
      const voices = window.speechSynthesis.getVoices?.() ?? [];
      const matchingVoice =
        voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase()) ??
        voices.find((v) => v.lang.toLowerCase().startsWith(targetLang.split('-')[0]!.toLowerCase()));
      if (matchingVoice) {
        utterance.voice = matchingVoice;
      }
      window.speechSynthesis.speak(utterance);
    },
    [lang, muted, ttsSupported],
  );

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (next) {
        stopSpeaking();
      }
      return next;
    });
  }, [stopSpeaking]);

  const stopListening = useCallback(() => {
    recognitionRef.current?.stop();
    setListening(false);
  }, []);

  const startListening = useCallback(() => {
    if (typeof window === 'undefined') return;
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) {
      setVoiceError('Voice input is not supported in this browser. Please type your message.');
      return;
    }

    stopSpeaking();
    setVoiceError(null);

    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.interimResults = true;
    recognition.continuous = false;

    recognition.onresult = (event) => {
      let combined = '';
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        if (res && res[0]) {
          combined += res[0].transcript;
        }
      }
      const trimmed = combined.trim();
      if (trimmed) {
        onTranscriptRef.current(trimmed);
      }
    };

    recognition.onerror = (event) => {
      if (event.error === 'not-allowed') {
        setVoiceError('Microphone access was denied. Allow mic permission or type your message.');
      } else if (event.error === 'no-speech') {
        setVoiceError('No speech detected. Try again or type your message.');
      } else if (event.error !== 'aborted') {
        setVoiceError(`Voice error (${event.error}). Please type your message.`);
      }
      setListening(false);
    };

    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      setVoiceError('Could not start microphone. Please type your message.');
      setListening(false);
    }
  }, [lang, stopSpeaking]);

  return {
    sttSupported,
    ttsSupported,
    listening,
    muted,
    voiceError,
    startListening,
    stopListening,
    toggleMute,
    speak,
    stopSpeaking,
  };
}
