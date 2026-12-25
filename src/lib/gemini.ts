import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check your key in Settings > Secrets.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function formatGeminiError(error: unknown): { status: number; message: string } {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  if (lower.includes('api_key_invalid') || lower.includes('not configured')) {
    return {
      status: 400,
      message: `${raw} Check Settings > Secrets for your Gemini API key.`,
    };
  }
  if (lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      message: `${raw} Verify your API key permissions in Settings > Secrets.`,
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message: `${raw} Selected model may require a billing-enabled paid key in Settings > Secrets.`,
    };
  }
  return { status: 500, message: raw || 'Gemini request failed' };
}

export async function generateOrEditImage(params: {
  prompt: string;
  aspectRatio?: string;
  imageSize?: string;
  imageBase64?: string;
  imageMimeType?: string;
  useGoogleSearch?: boolean;
}) {
  const ai = getGeminiClient();
  const parts: Array<
    | { text: string }
    | { inlineData: { data: string; mimeType: string } }
  > = [];

  if (params.imageBase64 && params.imageMimeType) {
    parts.push({
      inlineData: {
        data: params.imageBase64,
        mimeType: params.imageMimeType,
      },
    });
  }
  parts.push({ text: params.prompt });

  const allowedAspectRatios = new Set([
    '1:1',
    '3:4',
    '4:3',
    '9:16',
    '16:9',
    '1:4',
    '4:1',
    '1:8',
    '8:1',
  ]);
  const allowedImageSizes = new Set(['1K', '2K', '4K']);
  const aspectRatio =
    params.aspectRatio && allowedAspectRatios.has(params.aspectRatio)
      ? params.aspectRatio
      : '1:1';
  const imageSize =
    params.imageSize && allowedImageSizes.has(params.imageSize)
      ? params.imageSize
      : '1K';

  const response = await ai.models.generateContent({
    model: 'gemini-nano-banana-2.1',
    contents: { parts },
    config: {
      imageConfig: {
        aspectRatio,
        imageSize,
      },
      ...(params.useGoogleSearch
        ? {
            tools: [
              {
                googleSearch: {
                  searchTypes: {
                    webSearch: {},
                    imageSearch: {},
                  },
                },
              },
            ],
          }
        : {}),
    },
  });

  let imageUrl = '';
  const captions: string[] = [];

  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    if (part.inlineData?.data) {
      const mime = part.inlineData.mimeType || 'image/png';
      imageUrl = `data:${mime};base64,${part.inlineData.data}`;
    } else if (part.text) {
      captions.push(part.text);
    }
  }

  if (!imageUrl) {
    throw new Error('Model returned no image output. Try refining your visual prompt.');
  }

  return {
    imageUrl,
    caption: captions.join('\n').trim(),
    model: 'gemini-nano-banana-2.1',
  };
}

export async function searchWithGrounding(query: string) {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: query,
    config: {
      systemInstruction:
        'You are the JanBazar ERP Market & Supply Chain Intelligence Analyst. Provide concise, accurate, up-to-date answers grounded in Google Search.',
      tools: [{ googleSearch: {} }],
    },
  });

  const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const sources = rawChunks
    .map((chunk) => {
      const web = (chunk as { web?: { uri?: string; title?: string } }).web;
      if (!web?.uri) return null;
      return {
        uri: web.uri,
        title: web.title || web.uri,
      };
    })
    .filter((s): s is { uri: string; title: string } => s !== null);

  return {
    text: response.text || '',
    sources,
    model: 'gemini-4-hydrogen',
  };
}

export async function mapsWithGrounding(params: {
  query: string;
  latitude?: number;
  longitude?: number;
}) {
  const ai = getGeminiClient();
  const hasCoords =
    typeof params.latitude === 'number' &&
    Number.isFinite(params.latitude) &&
    typeof params.longitude === 'number' &&
    Number.isFinite(params.longitude);

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: params.query,
    config: {
      systemInstruction:
        'You are the JanBazar ERP Logistics & Hub Locator. Help users discover warehouses, logistics corridors, suppliers, and commercial distribution points using Google Maps grounding.',
      tools: [{ googleMaps: {} }],
      ...(hasCoords
        ? {
            toolConfig: {
              retrievalConfig: {
                latLng: {
                  latitude: params.latitude!,
                  longitude: params.longitude!,
                },
              },
            },
          }
        : {}),
    },
  });

  const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const places: Array<{ uri: string; title: string; snippet?: string }> = [];

  for (const chunk of rawChunks) {
    const maps = (
      chunk as {
        maps?: {
          uri?: string;
          title?: string;
          placeAnswerSources?: { reviewSnippets?: Array<{ content?: string }> };
        };
      }
    ).maps;
    if (maps?.uri) {
      const snippet = maps.placeAnswerSources?.reviewSnippets?.[0]?.content;
      places.push({
        uri: maps.uri,
        title: maps.title || 'View on Google Maps',
        ...(snippet ? { snippet } : {}),
      });
    }
  }

  return {
    text: response.text || '',
    places,
    model: 'gemini-4-hydrogen',
  };
}

export async function transcribeAudioClip(params: {
  audioBase64: string;
  mimeType: string;
  prompt?: string;
}) {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType || 'audio/webm',
            data: params.audioBase64,
          },
        },
        {
          text:
            params.prompt ||
            'Transcribe this audio accurately, preserving SKU codes, currency amounts, and punctuation.',
        },
      ],
    },
  });

  return {
    transcript: response.text || '',
    model: 'gemini-3.5-transcribe',
  };
}

export async function generateVideoWithOmni(params: {
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration?: string;
  imageBase64?: string;
  imageMimeType?: string;
}) {
  const ai = getGeminiClient();
  const aspectRatio = params.aspectRatio === '9:16' ? '9:16' : '16:9';
  const input =
    params.imageBase64 && params.imageMimeType
      ? [
          {
            type: 'image' as const,
            mime_type: params.imageMimeType,
            data: params.imageBase64,
          },
          {
            type: 'text' as const,
            text: params.prompt,
          },
        ]
      : params.prompt;

  const interaction = await ai.interactions.create(
    {
      model: 'gemini-omni-1.2-flash',
      input,
      background: false,
      store: false,
      stream: false,
      response_format: {
        type: 'video',
        aspect_ratio: aspectRatio,
        duration: params.duration || '8s',
        resolution: '720p',
      },
    },
    { timeout: 300000 },
  );

  const videoPart = interaction.output_video;
  if (!videoPart || (!videoPart.data && !videoPart.uri)) {
    throw new Error('Video generation completed without a playable video payload.');
  }

  const mimeType = videoPart.mime_type || 'video/mp4';
  const videoUrl = videoPart.data
    ? `data:${mimeType};base64,${videoPart.data}`
    : videoPart.uri || '';

  return {
    videoUrl,
    mimeType,
    aspectRatio,
    model: 'gemini-omni-1.2-flash',
  };
}

export async function generateMusicTrack(params: {
  prompt: string;
  model?: 'lyria-3-clip-preview' | 'lyria-3-pro-preview';
  imageBase64?: string;
  imageMimeType?: string;
}) {
  const ai = getGeminiClient();
  const model: 'lyria-3-clip-preview' | 'lyria-3-pro-preview' =
    params.model === 'lyria-3-pro-preview' ? 'lyria-3-pro-preview' : 'lyria-3-clip-preview';

  const contents =
    params.imageBase64 && params.imageMimeType
      ? {
          parts: [
            { text: params.prompt },
            {
              inlineData: {
                data: params.imageBase64,
                mimeType: params.imageMimeType,
              },
            },
          ],
        }
      : params.prompt;

  // Omit responseModalities so both MP3 inlineData and lyrics/metadata text parts stream back
  const response = await ai.models.generateContentStream({
    model,
    contents,
  });

  const audioChunks: Buffer[] = [];
  let lyrics = '';
  let mimeType = 'audio/mpeg';

  for await (const chunk of response) {
    const parts = chunk.candidates?.[0]?.content?.parts;
    if (!parts) continue;
    for (const part of parts) {
      if (part.inlineData?.data) {
        if (audioChunks.length === 0 && part.inlineData.mimeType) {
          mimeType = part.inlineData.mimeType;
        }
        audioChunks.push(Buffer.from(part.inlineData.data, 'base64'));
      }
      if (part.text) {
        lyrics += part.text;
      }
    }
  }

  if (audioChunks.length === 0) {
    throw new Error('Music generation completed without an audio stream payload.');
  }

  const audioBase64 = Buffer.concat(audioChunks).toString('base64');
  return {
    audioUrl: `data:${mimeType};base64,${audioBase64}`,
    mimeType,
    lyrics: lyrics.trim(),
    model,
  };
}

export async function connectLiveVoiceSession(options: {
  voiceName?: string;
  onAudio: (base64Pcm: string) => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onInterrupted: () => void;
  onTurnComplete: () => void;
  onError: (err: Error) => void;
  onClose: () => void;
}) {
  const ai = getGeminiClient();
  return ai.live.connect({
    model: 'gemini-3.8-live',
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: options.voiceName || 'Zephyr',
          },
        },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      systemInstruction:
        'You are the JanBazar ERP Voice Copilot. Speak clearly and concisely to help warehouse operators, state/district dealers, and finance admins with inventory restocking, GST billing, 6-tier dealer commissions, and operational workflows.',
    },
    callbacks: {
      onmessage: (message: LiveServerMessage) => {
        const content = message.serverContent;
        if (content?.inputTranscription?.text) {
          options.onInputTranscript(content.inputTranscription.text);
        }
        if (content?.outputTranscription?.text) {
          options.onOutputTranscript(content.outputTranscription.text);
        }
        for (const part of content?.modelTurn?.parts ?? []) {
          if (part.inlineData?.data) {
            options.onAudio(part.inlineData.data);
          }
        }
        if (content?.interrupted) {
          options.onInterrupted();
        }
        if (content?.turnComplete) {
          options.onTurnComplete();
        }
      },
      onerror: (e: { message?: string }) => {
        options.onError(new Error(e?.message || 'Gemini Live session error'));
      },
      onclose: () => {
        options.onClose();
      },
    },
  });
}
