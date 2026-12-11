/**
 * Turbovio Video Hosting API Client (v1)
 * Docs: https://turbovio.com/docs
 *
 * Used strictly as a fallback host for videos that cannot be uploaded to Dailymotion
 * (e.g., blacklisted titles, copyright takedowns, >3.8GB files, or encoding errors).
 */

export interface TurbovioUploadResult {
  success: boolean;
  playCode?: string;
  embedUrl?: string;
  videoUrl?: string;
  error?: string;
}

export interface TurbovioFileInfo {
  title: string;
  source: string;
  status: string;
  disabled_by_admin: boolean;
  core_state: string;
  created_at: string;
  updated_at: string;
  play_code: string;
  processing: any;
  meta?: {
    size_bytes?: number;
    height?: number;
  };
}

export interface TurbovioListResponse {
  items: TurbovioFileInfo[];
  total: number;
  page: number;
  limit: number;
}

export class TurbovioClient {
  private baseUrl = 'https://api.turbovio.com/v1';
  private apiKey: string;
  private playerDomain: string;
  private folder: string;

  constructor(apiKey?: string, playerDomain?: string, folder?: string) {
    this.apiKey = apiKey || process.env.TURBOVIO_API || process.env.TURBOVIO_API_KEY || '';
    const rawDomain = playerDomain || process.env.TURBOVIO_PLAYER_DOMAIN || 'https://turbovio.com/e';
    this.playerDomain = rawDomain.replace(/\/+$/, '');
    this.folder = folder || process.env.TURBOVIO_FOLDER || 'mult-audio';

    if (!this.apiKey) {
      throw new Error('TURBOVIO_API is not configured in environment variables');
    }
  }

  getFolder(): string {
    return this.folder;
  }

  buildEmbedUrl(playCode: string): string {
    return `${this.playerDomain}/${playCode}`;
  }

  /**
   * Queue a remote URL ingestion on Turbovio (`POST /v1/files/fetch`).
   */
  async uploadByRemoteUrl(
    directUrl: string,
    options: {
      title?: string;
      folder?: string;
    } = {}
  ): Promise<TurbovioUploadResult> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);

      const res = await fetch(`${this.baseUrl}/files/fetch`, {
        method: 'POST',
        headers: {
          'X-Api-Key': this.apiKey,
          'Content-Type': 'application/json',
          'User-Agent': 'Server-To-Dailymotion/TurbovioFallback',
        },
        body: JSON.stringify({
          url: directUrl,
          ...(options.title ? { title: options.title } : {}),
          ...(options.folder || this.folder ? { folder: options.folder || this.folder } : {}),
        }),
        signal: controller.signal,
      });

      clearTimeout(timeout);
      const data = await res.json().catch(() => ({} as any));

      if (!res.ok) {
        return {
          success: false,
          error: data?.detail || data?.message || data?.error || `Turbovio HTTP ${res.status}`,
        };
      }

      const playCode = data?.play_code || data?.code || data?.file?.play_code;
      if (!playCode) {
        return {
          success: false,
          error: 'No play_code returned from Turbovio /v1/files/fetch',
        };
      }

      const embedUrl = this.buildEmbedUrl(playCode);
      return {
        success: true,
        playCode,
        embedUrl,
        videoUrl: embedUrl,
      };
    } catch (err) {
      return {
        success: false,
        error: `Turbovio remote fetch error: ${(err as Error).message}`,
      };
    }
  }

  /**
   * List files in the Turbovio library (`GET /v1/files`).
   */
  async listFiles(page = 1, limit = 20): Promise<TurbovioListResponse> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    const res = await fetch(`${this.baseUrl}/files?page=${page}&limit=${limit}`, {
      headers: { 'X-Api-Key': this.apiKey },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      throw new Error(`Turbovio listFiles failed: HTTP ${res.status}`);
    }
    return (await res.json()) as TurbovioListResponse;
  }

  /**
   * Inspect a single file by play_code (`GET /v1/files/{code}`).
   */
  async getFileInfo(playCode: string): Promise<TurbovioFileInfo | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    const res = await fetch(`${this.baseUrl}/files/${encodeURIComponent(playCode)}`, {
      headers: { 'X-Api-Key': this.apiKey },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Turbovio getFileInfo failed: HTTP ${res.status}`);
    }
    return (await res.json()) as TurbovioFileInfo;
  }
}
