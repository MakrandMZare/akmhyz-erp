import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  BookmarkCheck,
  Download,
  ExternalLink,
  Film,
  ImagePlus,
  Loader2,
  MapPin,
  Mic,
  MicOff,
  Music2,
  PhoneCall,
  PhoneOff,
  Search,
  Send,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  deleteAiWorkspaceEntry,
  saveAiWorkspaceEntry,
  subscribeAiWorkspaceEntries,
  subscribeUserWorkspace,
  updateUserRegionPreference,
  type AiToolType,
  type AiWorkspaceEntryDoc,
  type UserWorkspaceDoc,
} from '../lib/firestoreWorkspace.ts';

type AiSubTab = 'voice' | 'transcribe' | 'grounding' | 'image' | 'video' | 'music';

interface AiStudioViewProps {
  firebaseUser: User | null;
  onRequireSignIn: () => Promise<void>;
}

function fileToBase64(file: File): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Could not read file payload.'));
        return;
      }
      resolve({
        base64: result.slice(commaIdx + 1),
        mimeType: file.type || 'application/octet-stream',
      });
    };
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

function float32ToBase64Pcm16(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 0x8000;
  }
  return float32;
}

export function AiStudioView({ firebaseUser, onRequireSignIn }: AiStudioViewProps) {
  const [subTab, setSubTab] = useState<AiSubTab>('voice');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string>('');

  // Firestore Workspace state
  const [workspaceDoc, setWorkspaceDoc] = useState<UserWorkspaceDoc | null>(null);
  const [savedEntries, setSavedEntries] = useState<AiWorkspaceEntryDoc[]>([]);
  const [firestoreError, setFirestoreError] = useState<string>('');
  const [regionInput, setRegionInput] = useState('Maharashtra · West Zone');

  useEffect(() => {
    if (!firebaseUser) {
      setWorkspaceDoc(null);
      setSavedEntries([]);
      setFirestoreError('');
      return;
    }

    const unsubProfile = subscribeUserWorkspace(
      firebaseUser.uid,
      (docData) => {
        setWorkspaceDoc(docData);
        if (docData?.preferredRegion) {
          setRegionInput(docData.preferredRegion);
        }
      },
      (err) => setFirestoreError(err.message),
    );

    const unsubEntries = subscribeAiWorkspaceEntries(
      firebaseUser.uid,
      (rows) => setSavedEntries(rows),
      (err) => setFirestoreError(err.message),
    );

    return () => {
      unsubProfile();
      unsubEntries();
    };
  }, [firebaseUser]);

  const handleSaveToFirestore = async (
    key: string,
    payload: {
      toolType: AiToolType;
      title: string;
      prompt: string;
      resultSummary: string;
      groundingUrls?: string[];
    },
  ) => {
    if (!firebaseUser) {
      await onRequireSignIn();
      return;
    }
    setSavingId(key);
    setFirestoreError('');
    try {
      await saveAiWorkspaceEntry(
        firebaseUser.uid,
        firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'JanBazar Partner',
        payload,
      );
      setSaveNotice('Saved to Cloud Firestore.');
      setTimeout(() => setSaveNotice(''), 2500);
    } catch (err: unknown) {
      setFirestoreError(err instanceof Error ? err.message : 'Failed to save to Firestore.');
    } finally {
      setSavingId(null);
    }
  };

  // ==================== 1. LIVE VOICE COPILOT (gemini-3.8-live) ====================
  const [voiceName, setVoiceName] = useState('Zephyr');
  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'live' | 'error'>('idle');
  const [liveError, setLiveError] = useState('');
  const [liveTextInput, setLiveTextInput] = useState('');
  const [liveMessages, setLiveMessages] = useState<
    Array<{ id: string; speaker: 'Operator' | 'Copilot'; text: string }>
  >([]);

  const liveWsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeAudioNodesRef = useRef<AudioBufferSourceNode[]>([]);

  const clearPlaybackQueue = () => {
    for (const node of activeAudioNodesRef.current) {
      try {
        node.stop();
      } catch {
        // Already stopped
      }
    }
    activeAudioNodesRef.current = [];
    if (outputAudioCtxRef.current) {
      nextStartTimeRef.current = outputAudioCtxRef.current.currentTime;
    }
  };

  const stopLiveVoice = () => {
    clearPlaybackQueue();
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      void inputAudioCtxRef.current.close();
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      void outputAudioCtxRef.current.close();
      outputAudioCtxRef.current = null;
    }
    if (liveWsRef.current) {
      liveWsRef.current.close();
      liveWsRef.current = null;
    }
    setLiveStatus('idle');
  };

  useEffect(() => {
    return () => {
      stopLiveVoice();
    };
  }, []);

  const appendLiveTranscript = (speaker: 'Operator' | 'Copilot', chunk: string) => {
    const clean = chunk.trim();
    if (!clean) return;
    setLiveMessages((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.speaker === speaker) {
        return [
          ...prev.slice(0, -1),
          { ...last, text: `${last.text} ${clean}`.trim() },
        ];
      }
      return [
        ...prev,
        { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, speaker, text: clean },
      ];
    });
  };

  const startLiveVoice = async () => {
    stopLiveVoice();
    setLiveError('');
    setLiveStatus('connecting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      inputAudioCtxRef.current = inputCtx;
      outputAudioCtxRef.current = outputCtx;
      nextStartTimeRef.current = outputCtx.currentTime;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(
        `${proto}//${window.location.host}/api/ai/live?voice=${encodeURIComponent(voiceName)}`,
      );
      liveWsRef.current = ws;

      ws.onopen = () => {
        const source = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (event) => {
          if (ws.readyState !== WebSocket.OPEN) return;
          const pcm = float32ToBase64Pcm16(event.inputBuffer.getChannelData(0));
          ws.send(JSON.stringify({ audio: pcm }));
        };

        source.connect(processor);
        processor.connect(inputCtx.destination);
      };

      ws.onmessage = (event) => {
        const msg = JSON.parse(event.data) as {
          status?: string;
          audio?: string;
          inputTranscript?: string;
          outputTranscript?: string;
          interrupted?: boolean;
          error?: string;
        };

        if (msg.status === 'connected') {
          setLiveStatus('live');
        }
        if (msg.error) {
          setLiveError(msg.error);
          setLiveStatus('error');
        }
        if (msg.inputTranscript) {
          appendLiveTranscript('Operator', msg.inputTranscript);
        }
        if (msg.outputTranscript) {
          appendLiveTranscript('Copilot', msg.outputTranscript);
        }
        if (msg.interrupted) {
          clearPlaybackQueue();
        }
        if (msg.audio && outputAudioCtxRef.current) {
          const ctx = outputAudioCtxRef.current;
          if (ctx.state === 'suspended') {
            void ctx.resume();
          }
          const samples = base64Pcm16ToFloat32(msg.audio);
          const buffer = ctx.createBuffer(1, samples.length, 24000);
          buffer.getChannelData(0).set(samples);
          const sourceNode = ctx.createBufferSource();
          sourceNode.buffer = buffer;
          sourceNode.connect(ctx.destination);

          const startAt = Math.max(ctx.currentTime, nextStartTimeRef.current);
          sourceNode.start(startAt);
          nextStartTimeRef.current = startAt + buffer.duration;
          activeAudioNodesRef.current.push(sourceNode);
          sourceNode.onended = () => {
            activeAudioNodesRef.current = activeAudioNodesRef.current.filter(
              (n) => n !== sourceNode,
            );
          };
        }
      };

      ws.onerror = () => {
        setLiveError('Live WebSocket connection encountered an error.');
        setLiveStatus('error');
      };

      ws.onclose = () => {
        setLiveStatus((curr) => (curr === 'error' ? 'error' : 'idle'));
      };
    } catch (err: unknown) {
      stopLiveVoice();
      setLiveError(
        err instanceof Error
          ? err.message
          : 'Microphone permission or Live API connection failed.',
      );
      setLiveStatus('error');
    }
  };

  const handleSendLiveText = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = liveTextInput.trim();
    if (!trimmed || liveWsRef.current?.readyState !== WebSocket.OPEN) return;
    liveWsRef.current.send(JSON.stringify({ text: trimmed }));
    appendLiveTranscript('Operator', trimmed);
    setLiveTextInput('');
  };

  // ==================== 2. AUDIO TRANSCRIPTION (gemini-3.5-transcribe) ====================
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [transcribePrompt, setTranscribePrompt] = useState(
    'Transcribe warehouse dispatch notes accurately, including SKU codes and INR figures.',
  );
  const [transcribeLoading, setTranscribeLoading] = useState(false);
  const [transcriptText, setTranscriptText] = useState('');
  const [transcribeError, setTranscribeError] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  const runTranscriptionRequest = async (base64: string, mimeType: string) => {
    setTranscribeLoading(true);
    setTranscribeError('');
    try {
      const res = await fetch('/api/ai/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: base64,
          mimeType,
          prompt: transcribePrompt,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.error || 'Transcription failed');
      }
      setTranscriptText(body.transcript || '');
    } catch (err: unknown) {
      setTranscribeError(err instanceof Error ? err.message : 'Transcription error');
    } finally {
      setTranscribeLoading(false);
    }
  };

  const startMicRecording = async () => {
    setTranscribeError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recordedChunksRef.current = [];
      setRecordSeconds(0);
      setIsRecording(true);

      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current !== null) {
          clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        const blob = new Blob(recordedChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        const reader = new FileReader();
        reader.onload = () => {
          const resStr = String(reader.result || '');
          const comma = resStr.indexOf(',');
          if (comma !== -1) {
            void runTranscriptionRequest(
              resStr.slice(comma + 1),
              blob.type || 'audio/webm',
            );
          }
        };
        reader.readAsDataURL(blob);
      };

      recorder.start();
    } catch (err: unknown) {
      setIsRecording(false);
      setTranscribeError(
        err instanceof Error ? err.message : 'Unable to access microphone.',
      );
    }
  };

  const stopMicRecording = () => {
    setIsRecording(false);
    mediaRecorderRef.current?.stop();
  };

  const handleUploadAudioFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { base64, mimeType } = await fileToBase64(file);
      await runTranscriptionRequest(base64, mimeType);
    } catch (err: unknown) {
      setTranscribeError(err instanceof Error ? err.message : 'Failed to read audio file.');
    }
  };

  // ==================== 3. SEARCH & MAPS GROUNDING (gemini-4-hydrogen) ====================
  const [groundingMode, setGroundingMode] = useState<'search' | 'maps'>('search');
  const [groundingQuery, setGroundingQuery] = useState(
    'India GST e-way bill rules and B2B wholesale supply chain trends 2026',
  );
  const [useGeoCoords, setUseGeoCoords] = useState(false);
  const [groundingLoading, setGroundingLoading] = useState(false);
  const [groundingAnswer, setGroundingAnswer] = useState('');
  const [searchSources, setSearchSources] = useState<Array<{ uri: string; title: string }>>([]);
  const [mapsPlaces, setMapsPlaces] = useState<
    Array<{ uri: string; title: string; snippet?: string }>
  >([]);
  const [groundingError, setGroundingError] = useState('');

  const handleRunGrounding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groundingQuery.trim()) return;
    setGroundingLoading(true);
    setGroundingError('');
    setGroundingAnswer('');
    setSearchSources([]);
    setMapsPlaces([]);

    try {
      if (groundingMode === 'search') {
        const res = await fetch('/api/ai/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: groundingQuery.trim() }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || 'Search grounding request failed');
        setGroundingAnswer(body.text || '');
        setSearchSources(Array.isArray(body.sources) ? body.sources : []);
      } else {
        let coords: { latitude: number; longitude: number } | undefined;
        if (useGeoCoords && 'geolocation' in navigator) {
          coords = await new Promise((resolve) => {
            navigator.geolocation.getCurrentPosition(
              (pos) =>
                resolve({
                  latitude: pos.coords.latitude,
                  longitude: pos.coords.longitude,
                }),
              () => resolve(undefined),
              { timeout: 5000 },
            );
          });
        }
        const res = await fetch('/api/ai/maps', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: groundingQuery.trim(),
            ...(coords ?? {}),
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || 'Maps grounding request failed');
        setGroundingAnswer(body.text || '');
        setMapsPlaces(Array.isArray(body.places) ? body.places : []);
      }
    } catch (err: unknown) {
      setGroundingError(err instanceof Error ? err.message : 'Grounding failed.');
    } finally {
      setGroundingLoading(false);
    }
  };

  // ==================== 4. IMAGE STUDIO (gemini-nano-banana-2.1) ====================
  const [imagePrompt, setImagePrompt] = useState(
    'Commercial product photography of a JanBazar smart retail POS terminal and barcode scanner on a clean studio plinth, subtle royal violet and amber rim light',
  );
  const [imageAspectRatio, setImageAspectRatio] = useState('1:1');
  const [imageSize, setImageSize] = useState('1K');
  const [imageUseSearch, setImageUseSearch] = useState(false);
  const [editSourceImage, setEditSourceImage] = useState<{
    base64: string;
    mimeType: string;
    previewUrl: string;
    name: string;
  } | null>(null);
  const [imageLoading, setImageLoading] = useState(false);
  const [generatedImageUrl, setGeneratedImageUrl] = useState('');
  const [generatedImageCaption, setGeneratedImageCaption] = useState('');
  const [imageHistory, setImageHistory] = useState<
    Array<{ id: string; url: string; prompt: string; caption: string; isEdit: boolean }>
  >([]);
  const [imageError, setImageError] = useState('');

  const handleUploadEditImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { base64, mimeType } = await fileToBase64(file);
      setEditSourceImage({
        base64,
        mimeType,
        previewUrl: `data:${mimeType};base64,${base64}`,
        name: file.name,
      });
    } catch (err: unknown) {
      setImageError(err instanceof Error ? err.message : 'Failed to load reference image.');
    }
  };

  const handleUseImageAsEditSource = (dataUrl: string, label = 'studio-result.png') => {
    if (!dataUrl.startsWith('data:')) return;
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return;
    const meta = dataUrl.slice(5, commaIdx);
    const mimeType = meta.split(';')[0] || 'image/png';
    setEditSourceImage({
      base64: dataUrl.slice(commaIdx + 1),
      mimeType,
      previewUrl: dataUrl,
      name: label,
    });
    setImagePrompt('');
  };

  const handleGenerateOrEditImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!imagePrompt.trim()) return;
    setImageLoading(true);
    setImageError('');
    try {
      const wasEdit = Boolean(editSourceImage);
      const res = await fetch('/api/ai/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: imagePrompt.trim(),
          aspectRatio: imageAspectRatio,
          imageSize,
          useGoogleSearch: imageUseSearch,
          ...(editSourceImage
            ? {
                imageBase64: editSourceImage.base64,
                imageMimeType: editSourceImage.mimeType,
              }
            : {}),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Image generation failed');
      const nextUrl = body.imageUrl || '';
      const nextCaption = body.caption || '';
      setGeneratedImageUrl(nextUrl);
      setGeneratedImageCaption(nextCaption);
      if (nextUrl) {
        setImageHistory((prev) => [
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            url: nextUrl,
            prompt: imagePrompt.trim(),
            caption: nextCaption,
            isEdit: wasEdit,
          },
          ...prev.slice(0, 5),
        ]);
      }
    } catch (err: unknown) {
      setImageError(err instanceof Error ? err.message : 'Image studio error.');
    } finally {
      setImageLoading(false);
    }
  };

  // ==================== 5. VIDEO STUDIO (gemini-omni-1.2-flash Interactions API) ====================
  const [videoPrompt, setVideoPrompt] = useState(
    'Smooth cinematic dolly shot across a modern smart fulfillment warehouse as autonomous parcel carts glide under violet and warm amber lighting.',
  );
  const [videoAspectRatio, setVideoAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [videoDuration, setVideoDuration] = useState('8s');
  const [videoSourceImage, setVideoSourceImage] = useState<{
    base64: string;
    mimeType: string;
    previewUrl: string;
    name: string;
  } | null>(null);
  const [videoLoading, setVideoLoading] = useState(false);
  const [generatedVideoUrl, setGeneratedVideoUrl] = useState('');
  const [videoError, setVideoError] = useState('');

  const handleUploadVideoSourcePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { base64, mimeType } = await fileToBase64(file);
      setVideoSourceImage({
        base64,
        mimeType,
        previewUrl: `data:${mimeType};base64,${base64}`,
        name: file.name,
      });
    } catch (err: unknown) {
      setVideoError(err instanceof Error ? err.message : 'Failed to load photo.');
    }
  };

  const handleUseGeneratedImageForVideo = () => {
    if (!generatedImageUrl.startsWith('data:')) return;
    const commaIdx = generatedImageUrl.indexOf(',');
    const meta = generatedImageUrl.slice(5, commaIdx);
    const mimeType = meta.split(';')[0] || 'image/png';
    setVideoSourceImage({
      base64: generatedImageUrl.slice(commaIdx + 1),
      mimeType,
      previewUrl: generatedImageUrl,
      name: 'ai-studio-frame.png',
    });
    setSubTab('video');
  };

  const handleGenerateVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!videoPrompt.trim()) return;
    setVideoLoading(true);
    setVideoError('');
    setGeneratedVideoUrl('');
    try {
      const res = await fetch('/api/ai/video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: videoPrompt.trim(),
          aspectRatio: videoAspectRatio,
          duration: videoDuration,
          ...(videoSourceImage
            ? {
                imageBase64: videoSourceImage.base64,
                imageMimeType: videoSourceImage.mimeType,
              }
            : {}),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Video generation failed');
      setGeneratedVideoUrl(body.videoUrl || '');
    } catch (err: unknown) {
      setVideoError(err instanceof Error ? err.message : 'Video generation error.');
    } finally {
      setVideoLoading(false);
    }
  };

  // ==================== 6. MUSIC STUDIO (Lyria 3 Clip & Pro) ====================
  const [musicPrompt, setMusicPrompt] = useState(
    'Upbeat, modern corporate electronic soundtrack for a JanBazar retail & logistics product showcase with warm synth plucks and crisp percussion.',
  );
  const [musicModel, setMusicModel] = useState<'lyria-3-clip-preview' | 'lyria-3-pro-preview'>(
    'lyria-3-clip-preview',
  );
  const [musicSourceImage, setMusicSourceImage] = useState<{
    base64: string;
    mimeType: string;
    previewUrl: string;
    name: string;
  } | null>(null);
  const [musicLoading, setMusicLoading] = useState(false);
  const [generatedAudioUrl, setGeneratedAudioUrl] = useState('');
  const [generatedMusicLyrics, setGeneratedMusicLyrics] = useState('');
  const [generatedMusicModelUsed, setGeneratedMusicModelUsed] = useState('');
  const [musicError, setMusicError] = useState('');

  const handleUploadMusicRefImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { base64, mimeType } = await fileToBase64(file);
      setMusicSourceImage({
        base64,
        mimeType,
        previewUrl: `data:${mimeType};base64,${base64}`,
        name: file.name,
      });
    } catch (err: unknown) {
      setMusicError(err instanceof Error ? err.message : 'Failed to load reference image.');
    }
  };

  const handleUseGeneratedImageForMusic = () => {
    if (!generatedImageUrl.startsWith('data:')) return;
    const commaIdx = generatedImageUrl.indexOf(',');
    const meta = generatedImageUrl.slice(5, commaIdx);
    const mimeType = meta.split(';')[0] || 'image/png';
    setMusicSourceImage({
      base64: generatedImageUrl.slice(commaIdx + 1),
      mimeType,
      previewUrl: generatedImageUrl,
      name: 'ai-studio-cover.png',
    });
    setSubTab('music');
  };

  const handleGenerateMusic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!musicPrompt.trim()) return;
    setMusicLoading(true);
    setMusicError('');
    setGeneratedAudioUrl('');
    setGeneratedMusicLyrics('');
    try {
      const res = await fetch('/api/ai/music', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: musicPrompt.trim(),
          model: musicModel,
          ...(musicSourceImage
            ? {
                imageBase64: musicSourceImage.base64,
                imageMimeType: musicSourceImage.mimeType,
              }
            : {}),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Music generation failed');
      setGeneratedAudioUrl(body.audioUrl || '');
      setGeneratedMusicLyrics(body.lyrics || '');
      setGeneratedMusicModelUsed(body.model || musicModel);
    } catch (err: unknown) {
      setMusicError(err instanceof Error ? err.message : 'Music generation error.');
    } finally {
      setMusicLoading(false);
    }
  };

  const SUB_TABS: Array<{ id: AiSubTab; label: string; modelTag: string; icon: typeof Mic }> = [
    { id: 'voice', label: 'Live Voice', modelTag: 'gemini-3.8-live', icon: PhoneCall },
    { id: 'transcribe', label: 'Transcribe', modelTag: 'gemini-3.5-transcribe', icon: AudioLines },
    { id: 'grounding', label: 'Search & Maps', modelTag: 'gemini-4-hydrogen', icon: Search },
    { id: 'image', label: 'Image Studio', modelTag: 'gemini-nano-banana-2.1', icon: ImagePlus },
    { id: 'video', label: 'Video & Animate', modelTag: 'gemini-omni-1.2-flash', icon: Film },
    { id: 'music', label: 'Music Studio', modelTag: 'lyria-3', icon: Music2 },
  ];

  return (
    <div className="space-y-6">
      {/* Header Strip */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Multimodal Operations Suite · Cloud Firestore History Sync · Server-Side Gemini
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            JanBazar AI Studio
          </h1>
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 overflow-x-auto">
          {SUB_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {(saveNotice || firestoreError) && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs ${
            firestoreError
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {firestoreError || saveNotice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Primary Active AI Tool Workspace */}
        <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white p-6 space-y-5">
          {/* 1. LIVE VOICE COPILOT */}
          {subTab === 'voice' && (
            <>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Real-Time Voice Copilot
                  </h2>
                  <p className="text-xs text-slate-500">
                    Bidirectional 16kHz/24kHz PCM streaming via Live API · gemini-3.8-live
                  </p>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <select
                    value={voiceName}
                    disabled={liveStatus === 'live' || liveStatus === 'connecting'}
                    onChange={(e) => setVoiceName(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-[#5B14B8] focus:outline-none"
                  >
                    <option value="Zephyr">Voice: Zephyr</option>
                    <option value="Kore">Voice: Kore</option>
                    <option value="Puck">Voice: Puck</option>
                    <option value="Charon">Voice: Charon</option>
                    <option value="Fenrir">Voice: Fenrir</option>
                  </select>

                  {liveStatus === 'live' || liveStatus === 'connecting' ? (
                    <button
                      type="button"
                      onClick={stopLiveVoice}
                      className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <PhoneOff className="h-3.5 w-3.5" />
                      End Voice Call
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={startLiveVoice}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#5B14B8] px-4 py-2 text-xs font-medium text-white hover:bg-[#4A0D9E] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <PhoneCall className="h-3.5 w-3.5" />
                      Start Voice Call
                    </button>
                  )}
                </div>
              </div>

              {liveError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {liveError}
                </div>
              )}

              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>
                  Session State:{' '}
                  <strong className="text-slate-900">
                    {liveStatus === 'live'
                      ? 'Connected · Listening & Speaking'
                      : liveStatus === 'connecting'
                        ? 'Establishing Live Bridge...'
                        : liveStatus === 'error'
                          ? 'Connection Error'
                          : 'Standby'}
                  </strong>
                </span>
                {liveMessages.length > 0 && (
                  <button
                    type="button"
                    disabled={savingId === 'voice'}
                    onClick={() =>
                      handleSaveToFirestore('voice', {
                        toolType: 'voice',
                        title: `Voice Copilot Session (${voiceName})`,
                        prompt: liveMessages[0]?.text || 'Live Voice Session',
                        resultSummary: liveMessages
                          .map((m) => `${m.speaker}: ${m.text}`)
                          .join('\n'),
                      })
                    }
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B14B8] hover:text-[#4A0D9E] cursor-pointer"
                  >
                    <BookmarkCheck className="h-3.5 w-3.5" />
                    Save Transcript
                  </button>
                )}
              </div>

              <div className="h-64 overflow-y-auto rounded-lg bg-slate-50 p-4 space-y-3">
                {liveMessages.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Press <strong>Start Voice Call</strong> to speak directly with JanBazar ERP Copilot about stock alerts, GST invoicing, or tier payouts.
                  </p>
                ) : (
                  liveMessages.map((m) => (
                    <div key={m.id} className="text-xs leading-relaxed">
                      <span
                        className={`font-semibold ${
                          m.speaker === 'Copilot' ? 'text-[#5B14B8]' : 'text-slate-900'
                        }`}
                      >
                        {m.speaker}:
                      </span>{' '}
                      <span className="text-slate-700">{m.text}</span>
                    </div>
                  ))
                )}
              </div>

              <form onSubmit={handleSendLiveText} className="flex items-center gap-2">
                <input
                  type="text"
                  value={liveTextInput}
                  onChange={(e) => setLiveTextInput(e.target.value)}
                  disabled={liveStatus !== 'live'}
                  placeholder={
                    liveStatus === 'live'
                      ? 'Optionally send a text message during the live voice call...'
                      : 'Start a voice session above to converse in real-time'
                  }
                  className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none disabled:bg-slate-50"
                />
                <button
                  type="submit"
                  disabled={liveStatus !== 'live' || !liveTextInput.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </button>
              </form>
            </>
          )}

          {/* 2. AUDIO TRANSCRIPTION */}
          {subTab === 'transcribe' && (
            <>
              <div className="border-b border-slate-100 pb-4">
                <h2 className="text-base font-semibold text-slate-900">
                  Warehouse & Dispatch Audio Transcription
                </h2>
                <p className="text-xs text-slate-500">
                  Microphone capture or audio file upload · gemini-3.5-transcribe
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Transcription Instruction
                </label>
                <input
                  type="text"
                  value={transcribePrompt}
                  onChange={(e) => setTranscribePrompt(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {isRecording ? (
                  <button
                    type="button"
                    onClick={stopMicRecording}
                    className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <MicOff className="h-4 w-4" />
                    <span className="font-mono tabular-nums">
                      Stop Recording ({recordSeconds}s)
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={transcribeLoading}
                    onClick={startMicRecording}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#5B14B8] px-4 py-2 text-xs font-medium text-white hover:bg-[#4A0D9E] transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Mic className="h-4 w-4" />
                    Record Microphone
                  </button>
                )}

                <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:border-[#5B14B8] hover:text-[#5B14B8] transition-colors cursor-pointer">
                  <Upload className="h-4 w-4" />
                  Upload Audio File
                  <input
                    type="file"
                    accept="audio/*"
                    onChange={handleUploadAudioFile}
                    className="hidden"
                  />
                </label>
              </div>

              {transcribeError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {transcribeError}
                </div>
              )}

              <div className="rounded-lg bg-slate-50 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    Transcript Output
                  </span>
                  {transcriptText && (
                    <button
                      type="button"
                      disabled={savingId === 'transcribe'}
                      onClick={() =>
                        handleSaveToFirestore('transcribe', {
                          toolType: 'transcribe',
                          title: 'Audio Transcription Log',
                          prompt: transcribePrompt,
                          resultSummary: transcriptText,
                        })
                      }
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B14B8] hover:text-[#4A0D9E] cursor-pointer"
                    >
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      Save to Firestore
                    </button>
                  )}
                </div>

                {transcribeLoading ? (
                  <div className="flex items-center gap-2 py-6 text-xs text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin text-[#5B14B8]" />
                    Transcribing audio with gemini-3.5-transcribe...
                  </div>
                ) : transcriptText ? (
                  <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                    {transcriptText}
                  </p>
                ) : (
                  <p className="text-xs text-slate-500">
                    Record spoken warehouse inspection logs or upload an audio memo to transcribe it cleanly.
                  </p>
                )}
              </div>
            </>
          )}

          {/* 3. SEARCH & MAPS GROUNDING */}
          {subTab === 'grounding' && (
            <>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Live Search & Maps Supply Chain Intelligence
                  </h2>
                  <p className="text-xs text-slate-500">
                    Real-time web & location grounding · gemini-4-hydrogen
                  </p>
                </div>

                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setGroundingMode('search');
                      setGroundingQuery(
                        'India GST e-way bill rules and B2B wholesale supply chain trends 2026',
                      );
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      groundingMode === 'search'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Search className="h-3.5 w-3.5" />
                    Google Search
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setGroundingMode('maps');
                      setGroundingQuery(
                        'Major logistics parks and cold-chain warehouses near Pune and Bhiwandi',
                      );
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      groundingMode === 'maps'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    Google Maps
                  </button>
                </div>
              </div>

              <form onSubmit={handleRunGrounding} className="space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={groundingQuery}
                    onChange={(e) => setGroundingQuery(e.target.value)}
                    placeholder={
                      groundingMode === 'search'
                        ? 'Ask about live market rates, GST updates, or vendor news...'
                        : 'Find distribution hubs, freight corridors, or commercial depots...'
                    }
                    className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={groundingLoading || !groundingQuery.trim()}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#5B14B8] px-4 py-2 text-xs font-medium text-white hover:bg-[#4A0D9E] transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    {groundingLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : groundingMode === 'search' ? (
                      <Search className="h-3.5 w-3.5" />
                    ) : (
                      <MapPin className="h-3.5 w-3.5" />
                    )}
                    {groundingMode === 'search' ? 'Search Grounding' : 'Maps Grounding'}
                  </button>
                </div>

                {groundingMode === 'maps' && (
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useGeoCoords}
                      onChange={(e) => setUseGeoCoords(e.target.checked)}
                      className="rounded border-slate-300 text-[#5B14B8]"
                    />
                    Include my current browser GPS coordinates for nearby results
                  </label>
                )}
              </form>

              {groundingError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {groundingError}
                </div>
              )}

              {groundingAnswer && (
                <div className="rounded-lg bg-slate-50 p-4 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">
                      Grounded Response ({groundingMode === 'search' ? 'Web' : 'Maps'})
                    </span>
                    <button
                      type="button"
                      disabled={savingId === 'grounding'}
                      onClick={() =>
                        handleSaveToFirestore('grounding', {
                          toolType: groundingMode,
                          title:
                            groundingMode === 'search'
                              ? 'Google Search Intel'
                              : 'Google Maps Hubs',
                          prompt: groundingQuery,
                          resultSummary: groundingAnswer,
                          groundingUrls:
                            groundingMode === 'search'
                              ? searchSources.map((s) => s.uri)
                              : mapsPlaces.map((p) => p.uri),
                        })
                      }
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B14B8] hover:text-[#4A0D9E] cursor-pointer"
                    >
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      Save Brief
                    </button>
                  </div>

                  <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                    {groundingAnswer}
                  </p>

                  {searchSources.length > 0 && (
                    <div className="border-t border-slate-200 pt-3 space-y-1.5">
                      <p className="text-xs font-semibold text-slate-700">
                        Verified Web Sources
                      </p>
                      <ul className="space-y-1">
                        {searchSources.map((src, idx) => (
                          <li key={`${src.uri}-${idx}`}>
                            <a
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs text-[#5B14B8] hover:underline"
                            >
                              <ExternalLink className="h-3 w-3 shrink-0" />
                              {src.title}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {mapsPlaces.length > 0 && (
                    <div className="border-t border-slate-200 pt-3 space-y-2">
                      <p className="text-xs font-semibold text-slate-700">
                        Google Maps Grounded Locations
                      </p>
                      <ul className="space-y-2">
                        {mapsPlaces.map((place, idx) => (
                          <li key={`${place.uri}-${idx}`} className="text-xs">
                            <a
                              href={place.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 font-medium text-[#5B14B8] hover:underline"
                            >
                              <MapPin className="h-3.5 w-3.5 shrink-0" />
                              {place.title}
                            </a>
                            {place.snippet && (
                              <p className="mt-0.5 text-slate-600 pl-5">
                                {place.snippet}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* 4. IMAGE STUDIO */}
          {subTab === 'image' && (
            <>
              <div className="border-b border-slate-100 pb-4">
                <h2 className="text-base font-semibold text-slate-900">
                  SKU & Marketing Image Creation & Editing
                </h2>
                <p className="text-xs text-slate-500">
                  Text-to-image and photo-guided editing · gemini-nano-banana-2.1
                </p>
              </div>

              <form onSubmit={handleGenerateOrEditImage} className="space-y-4">
                {editSourceImage && (
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-[#5B14B8]/25 bg-[#5B14B8]/[0.03] p-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={editSourceImage.previewUrl}
                        alt="Reference image for editing"
                        className="h-14 w-14 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          Editing Source: {editSourceImage.name}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Describe what to add, replace, restyle, or remove in your prompt below.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditSourceImage(null)}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 shrink-0 cursor-pointer"
                    >
                      Clear Source
                    </button>
                  </div>
                )}

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Visual Prompt {editSourceImage ? '(Edit Instructions)' : '(Create New Image)'}
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(editSourceImage
                        ? [
                            'Replace background with clean white studio sweep and soft contact shadow',
                            'Add warm amber festive lighting and a matte violet packaging box beside it',
                            'Convert into a high-contrast monochrome line illustration for carton stamping',
                          ]
                        : [
                            'Studio shot of smart barcode POS terminal with violet rim light',
                            'JanBazar corrugated shipping carton with crisp logistics iconography',
                            'Wide 4:1 retail warehouse fulfillment banner in violet and amber',
                          ]
                      ).map((preset, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setImagePrompt(preset)}
                          className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600 hover:border-[#5B14B8] hover:text-[#5B14B8] transition-colors cursor-pointer"
                        >
                          Preset {idx + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    value={imagePrompt}
                    onChange={(e) => setImagePrompt(e.target.value)}
                    required
                    placeholder={
                      editSourceImage
                        ? 'Describe the edits to apply to your source image (e.g., change background, add label, adjust lighting)...'
                        : 'Describe the product photo, banner, or packaging visual to generate...'
                    }
                    className="mt-1.5 w-full rounded-lg border border-slate-200 p-3 text-sm text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Aspect Ratio
                    </label>
                    <select
                      value={imageAspectRatio}
                      onChange={(e) => setImageAspectRatio(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-[#5B14B8] focus:outline-none"
                    >
                      <option value="1:1">1:1 Square</option>
                      <option value="16:9">16:9 Wide</option>
                      <option value="9:16">9:16 Vertical</option>
                      <option value="4:3">4:3 Catalog</option>
                      <option value="3:4">3:4 Poster</option>
                      <option value="4:1">4:1 Storefront Banner</option>
                      <option value="8:1">8:1 Ultra-Wide Header</option>
                      <option value="1:4">1:4 Tall Side Banner</option>
                      <option value="1:8">1:8 Vertical Strip</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Resolution
                    </label>
                    <select
                      value={imageSize}
                      onChange={(e) => setImageSize(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-[#5B14B8] focus:outline-none"
                    >
                      <option value="1K">1K Standard</option>
                      <option value="2K">2K High-Res</option>
                      <option value="4K">4K Ultra-HD</option>
                    </select>
                  </div>

                  <div className="flex items-end">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 py-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={imageUseSearch}
                        onChange={(e) => setImageUseSearch(e.target.checked)}
                        className="rounded border-slate-300 text-[#5B14B8]"
                      />
                      Web & Image Search context
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:border-[#5B14B8] hover:text-[#5B14B8] cursor-pointer">
                      <Upload className="h-3.5 w-3.5" />
                      {editSourceImage ? 'Replace Source Image' : 'Upload Image to Edit'}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleUploadEditImage}
                        className="hidden"
                      />
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={imageLoading}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#5B14B8] px-4 py-2 text-xs font-medium text-white hover:bg-[#4A0D9E] transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    {imageLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : editSourceImage ? (
                      <Wand2 className="h-3.5 w-3.5" />
                    ) : (
                      <ImagePlus className="h-3.5 w-3.5" />
                    )}
                    {imageLoading
                      ? editSourceImage
                        ? 'Applying Edit...'
                        : 'Generating Image...'
                      : editSourceImage
                        ? 'Apply Image Edit'
                        : 'Generate Image'}
                  </button>
                </div>
              </form>

              {imageError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {imageError}
                </div>
              )}

              {generatedImageUrl && (
                <div className="rounded-lg bg-slate-50 p-4 space-y-3">
                  <img
                    src={generatedImageUrl}
                    alt="Generated asset from gemini-nano-banana-2.1"
                    className="max-h-96 w-full rounded-lg bg-white object-contain border border-slate-200"
                  />
                  {generatedImageCaption && (
                    <p className="text-xs text-slate-600">{generatedImageCaption}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        handleUseImageAsEditSource(generatedImageUrl, 'generated-canvas.png')
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#5B14B8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#4A0D9E] cursor-pointer"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      Edit This Image
                    </button>
                    <a
                      href={generatedImageUrl}
                      download="janbazar-studio-asset.png"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download PNG
                    </a>
                    <button
                      type="button"
                      onClick={handleUseGeneratedImageForVideo}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-[#5B14B8] hover:border-[#5B14B8] cursor-pointer"
                    >
                      <Film className="h-3.5 w-3.5" />
                      Animate into Video
                    </button>
                    <button
                      type="button"
                      onClick={handleUseGeneratedImageForMusic}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-[#5B14B8] hover:border-[#5B14B8] cursor-pointer"
                    >
                      <Music2 className="h-3.5 w-3.5" />
                      Score Music
                    </button>
                    <button
                      type="button"
                      disabled={savingId === 'image'}
                      onClick={() =>
                        handleSaveToFirestore('image', {
                          toolType: 'image',
                          title: editSourceImage ? 'Edited Product Image' : 'Generated Product Image',
                          prompt: imagePrompt,
                          resultSummary:
                            generatedImageCaption ||
                            `Generated ${imageSize} (${imageAspectRatio}) asset via gemini-nano-banana-2.1.`,
                        })
                      }
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B14B8] hover:text-[#4A0D9E] cursor-pointer"
                    >
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      Save Log
                    </button>
                  </div>
                </div>
              )}

              {imageHistory.length > 1 && (
                <div className="border-t border-slate-100 pt-4 space-y-2">
                  <p className="text-xs font-semibold text-slate-700">
                    Session Image Iterations ({imageHistory.length})
                  </p>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                    {imageHistory.map((item, idx) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setGeneratedImageUrl(item.url);
                          setGeneratedImageCaption(item.caption);
                        }}
                        title={`View ${item.isEdit ? 'edited' : 'generated'} image #${idx + 1}: ${item.prompt}`}
                        className={`group relative overflow-hidden rounded-lg border bg-white aspect-square cursor-pointer ${
                          generatedImageUrl === item.url
                            ? 'border-[#5B14B8] ring-2 ring-[#5B14B8]/25'
                            : 'border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        <img
                          src={item.url}
                          alt={item.prompt}
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute bottom-1 left-1 rounded bg-slate-900/75 px-1.5 py-0.5 text-[9px] font-medium text-white">
                          {item.isEdit ? 'Edit' : 'New'}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* 5. VIDEO & IMAGE ANIMATION STUDIO */}
          {subTab === 'video' && (
            <>
              <div className="border-b border-slate-100 pb-4">
                <h2 className="text-base font-semibold text-slate-900">
                  Text-to-Video & Image Animation Studio
                </h2>
                <p className="text-xs text-slate-500">
                  Interactions API · gemini-omni-1.2-flash · 16:9 & 9:16
                </p>
              </div>

              <form onSubmit={handleGenerateVideo} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    {videoSourceImage
                      ? 'Image Animation Motion Prompt'
                      : 'Text-to-Video Scene Prompt'}
                  </label>
                  <textarea
                    rows={3}
                    value={videoPrompt}
                    onChange={(e) => setVideoPrompt(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-slate-200 p-3 text-sm text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Aspect Ratio
                    </label>
                    <select
                      value={videoAspectRatio}
                      onChange={(e) =>
                        setVideoAspectRatio(e.target.value === '9:16' ? '9:16' : '16:9')
                      }
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-[#5B14B8] focus:outline-none"
                    >
                      <option value="16:9">16:9 Landscape</option>
                      <option value="9:16">9:16 Portrait</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Clip Duration
                    </label>
                    <select
                      value={videoDuration}
                      onChange={(e) => setVideoDuration(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-[#5B14B8] focus:outline-none"
                    >
                      <option value="5s">5 seconds</option>
                      <option value="8s">8 seconds</option>
                      <option value="12s">12 seconds</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:border-[#5B14B8] hover:text-[#5B14B8] cursor-pointer">
                      <Upload className="h-3.5 w-3.5" />
                      {videoSourceImage
                        ? `Photo: ${videoSourceImage.name}`
                        : 'Upload Photo to Animate'}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleUploadVideoSourcePhoto}
                        className="hidden"
                      />
                    </label>
                    {videoSourceImage && (
                      <button
                        type="button"
                        onClick={() => setVideoSourceImage(null)}
                        className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Clear Photo
                      </button>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={videoLoading}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#5B14B8] px-4 py-2 text-xs font-medium text-white hover:bg-[#4A0D9E] transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    {videoLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Film className="h-3.5 w-3.5" />
                    )}
                    {videoLoading
                      ? 'Rendering Video...'
                      : videoSourceImage
                        ? 'Animate Photo'
                        : 'Generate Video'}
                  </button>
                </div>
              </form>

              {videoLoading && (
                <div className="rounded-lg bg-slate-50 p-4 text-xs text-slate-600 flex items-center gap-2.5">
                  <Loader2 className="h-4 w-4 animate-spin text-[#5B14B8]" />
                  Generating {videoAspectRatio} video via Interactions API (`gemini-omni-1.2-flash`). This typically takes 25–60 seconds.
                </div>
              )}

              {videoError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {videoError}
                </div>
              )}

              {generatedVideoUrl && (
                <div className="rounded-lg bg-slate-50 p-4 space-y-3">
                  <video
                    src={generatedVideoUrl}
                    controls
                    playsInline
                    loop
                    className="max-h-96 w-full rounded-lg bg-black"
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <a
                      href={generatedVideoUrl}
                      download="janbazar-omni-video.mp4"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download MP4
                    </a>
                    <button
                      type="button"
                      disabled={savingId === 'video'}
                      onClick={() =>
                        handleSaveToFirestore('video', {
                          toolType: 'video',
                          title: videoSourceImage
                            ? `Animated Video (${videoAspectRatio})`
                            : `Generated Video (${videoAspectRatio})`,
                          prompt: videoPrompt,
                          resultSummary: `Generated ${videoDuration} ${videoAspectRatio} video via gemini-omni-1.2-flash.`,
                        })
                      }
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B14B8] hover:text-[#4A0D9E] cursor-pointer"
                    >
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      Save Log
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {/* 6. MUSIC STUDIO (LYRIA 3 CLIP & PRO) */}
          {subTab === 'music' && (
            <>
              <div className="border-b border-slate-100 pb-4">
                <h2 className="text-base font-semibold text-slate-900">
                  Campaign & Brand Music Generation Studio
                </h2>
                <p className="text-xs text-slate-500">
                  Text-to-music & image-inspired MP3 synthesis · lyria-3-clip-preview (30s) & lyria-3-pro-preview (Full Track)
                </p>
              </div>

              <form onSubmit={handleGenerateMusic} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Music & Mood Prompt {musicSourceImage ? '(Image-Inspired Composition)' : '(Text-to-Music)'}
                  </label>
                  <textarea
                    rows={3}
                    value={musicPrompt}
                    onChange={(e) => setMusicPrompt(e.target.value)}
                    required
                    placeholder="Describe tempo, instruments, mood, genre, or vocal/lyric style..."
                    className="mt-1 w-full rounded-lg border border-slate-200 p-3 text-sm text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Lyria 3 Model Tier
                    </label>
                    <select
                      value={musicModel}
                      onChange={(e) =>
                        setMusicModel(
                          e.target.value === 'lyria-3-pro-preview'
                            ? 'lyria-3-pro-preview'
                            : 'lyria-3-clip-preview',
                        )
                      }
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-[#5B14B8] focus:outline-none"
                    >
                      <option value="lyria-3-clip-preview">
                        Lyria 3 Clip (lyria-3-clip-preview · Up to 30s)
                      </option>
                      <option value="lyria-3-pro-preview">
                        Lyria 3 Pro (lyria-3-pro-preview · Full-Length Track)
                      </option>
                    </select>
                  </div>

                  <div className="flex items-end gap-3">
                    <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:border-[#5B14B8] hover:text-[#5B14B8] cursor-pointer">
                      <Upload className="h-3.5 w-3.5" />
                      {musicSourceImage
                        ? `Ref: ${musicSourceImage.name}`
                        : 'Optional Cover / Reference Image'}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleUploadMusicRefImage}
                        className="hidden"
                      />
                    </label>
                    {musicSourceImage && (
                      <button
                        type="button"
                        onClick={() => setMusicSourceImage(null)}
                        className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {musicSourceImage && (
                  <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                    <img
                      src={musicSourceImage.previewUrl}
                      alt="Music reference artwork"
                      className="h-12 w-12 rounded object-cover border border-slate-200"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-800 truncate">
                        {musicSourceImage.name}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Included as multimodal visual inspiration alongside your music prompt.
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={musicLoading}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#5B14B8] px-4 py-2 text-xs font-medium text-white hover:bg-[#4A0D9E] transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    {musicLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Music2 className="h-3.5 w-3.5" />
                    )}
                    {musicLoading ? 'Composing MP3 Stream...' : 'Generate Music Track'}
                  </button>
                </div>
              </form>

              {musicLoading && (
                <div className="rounded-lg bg-slate-50 p-4 text-xs text-slate-600 flex items-center gap-2.5">
                  <Loader2 className="h-4 w-4 animate-spin text-[#5B14B8]" />
                  Streaming MP3 audio & lyrics/metadata from <code>{musicModel}</code>...
                </div>
              )}

              {musicError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {musicError}
                </div>
              )}

              {generatedAudioUrl && (
                <div className="rounded-lg bg-slate-50 p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">
                      Mastered Audio Track ({generatedMusicModelUsed || musicModel})
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">MP3 Stream</span>
                  </div>
                  <audio
                    controls
                    src={generatedAudioUrl}
                    className="w-full"
                  />
                  {generatedMusicLyrics && (
                    <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-1">
                      <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                        Generated Lyrics & Composition Notes
                      </p>
                      <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                        {generatedMusicLyrics}
                      </p>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-3">
                    <a
                      href={generatedAudioUrl}
                      download="janbazar-lyria-track.mp3"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download MP3
                    </a>
                    <button
                      type="button"
                      disabled={savingId === 'music'}
                      onClick={() =>
                        handleSaveToFirestore('music', {
                          toolType: 'music',
                          title: `Lyria Track (${generatedMusicModelUsed || musicModel})`,
                          prompt: musicPrompt,
                          resultSummary: generatedMusicLyrics
                            ? `Generated MP3 via ${generatedMusicModelUsed || musicModel}.\n${generatedMusicLyrics}`
                            : `Generated MP3 track via ${generatedMusicModelUsed || musicModel}.`,
                        })
                      }
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B14B8] hover:text-[#4A0D9E] cursor-pointer"
                    >
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      Save Log
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Cloud Firestore Workspace Persistence Panel */}
        <aside className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-6 space-y-5">
          <div>
            <p className="text-xs font-medium text-slate-500">
              Firebase Auth & Cloud Firestore
            </p>
            <h2 className="mt-0.5 text-base font-semibold text-slate-900">
              Synced User Workspace
            </h2>
          </div>

          {!firebaseUser ? (
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                Sign in with Google to persist your preferred distribution region, saved AI briefs, transcripts, and Dispatch Rush high scores in Cloud Firestore.
              </p>
              <button
                type="button"
                onClick={onRequireSignIn}
                className="w-full rounded-lg bg-[#5B14B8] px-4 py-2 text-xs font-medium text-white hover:bg-[#4A0D9E] transition-colors cursor-pointer"
              >
                Sign in with Google
              </button>
            </div>
          ) : (
            <>
              <div className="border-t border-slate-100 pt-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">Account</span>
                  <span className="font-medium text-slate-900 truncate max-w-[180px]">
                    {workspaceDoc?.displayName || firebaseUser.displayName || firebaseUser.email}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">Dispatch Rush Best</span>
                  <span className="font-mono font-semibold text-[#5B14B8] tabular-nums">
                    {(workspaceDoc?.bestGameScore ?? 0).toLocaleString('en-IN')} pts ·{' '}
                    {workspaceDoc?.gamesPlayed ?? 0} runs
                  </span>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={regionInput}
                    onChange={(e) => setRegionInput(e.target.value)}
                    placeholder="Preferred zone"
                    className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateUserRegionPreference(
                        firebaseUser.uid,
                        firebaseUser.displayName || firebaseUser.email || 'JanBazar Partner',
                        regionInput,
                      )
                    }
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-[#5B14B8] hover:text-[#5B14B8] cursor-pointer"
                  >
                    Save Zone
                  </button>
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4 space-y-3">
                <h3 className="text-xs font-semibold text-slate-900">
                  Saved Firestore Entries ({savedEntries.length})
                </h3>
                {savedEntries.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Save outputs from Live Voice, Audio Transcribe, Search/Maps, Image Studio, or Video Studio to sync them across sessions.
                  </p>
                ) : (
                  <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                    {savedEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className="border-b border-slate-100 pb-3 last:border-b-0 space-y-1"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {entry.title}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {entry.toolType} · {entry.prompt.slice(0, 48)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => deleteAiWorkspaceEntry(firebaseUser.uid, entry.id)}
                            aria-label="Delete saved entry"
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <p className="text-xs text-slate-600 line-clamp-3">
                          {entry.resultSummary}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
