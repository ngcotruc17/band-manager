import dotenv from 'dotenv';
dotenv.config();

export interface EnvConfig {
  PORT: number;
  MONGO_URI: string;
  JWT_SECRET: string;
  WEBHOOK_SECRET: string;
  CORS_ALLOWED_ORIGINS: string[];
  GOOGLE_CLIENT_ID: string;
  GOOGLE_ALLOWED_DOMAINS: string[];
  IS_PRODUCTION: boolean;
}

const parseOrigins = (rawOrigins?: string): string[] => {
  const defaults = [
    'http://localhost:3000',
    'http://localhost:5173',
    'https://sacband.vercel.app',
    'https://fptuband.vercel.app'
  ];

  if (!rawOrigins) return defaults;
  const parsed = rawOrigins.split(',').map(o => o.trim()).filter(Boolean);
  return parsed.length > 0 ? parsed : defaults;
};

export const DEFAULT_JWT_SECRET = 'mat_khau_bi_mat_cua_ban_123456';

export const getJwtSecret = (): string => process.env.JWT_SECRET || DEFAULT_JWT_SECRET;

export const getGoogleClientId = (): string => (process.env.GOOGLE_CLIENT_ID || '').trim();

export const getGoogleAllowedDomains = (): string[] =>
  (process.env.GOOGLE_ALLOWED_DOMAINS || '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);

export const env: EnvConfig = {
  PORT: Number(process.env.PORT) || 5000,
  MONGO_URI: process.env.MONGO_URI || 'mongodb://localhost:27017/band-booking',
  JWT_SECRET: getJwtSecret(),
  WEBHOOK_SECRET: process.env.WEBHOOK_SECRET || '',
  CORS_ALLOWED_ORIGINS: parseOrigins(process.env.CORS_ALLOWED_ORIGINS),
  GOOGLE_CLIENT_ID: getGoogleClientId(),
  GOOGLE_ALLOWED_DOMAINS: getGoogleAllowedDomains(),
  IS_PRODUCTION: process.env.NODE_ENV === 'production'
};

export const validateEnv = (): void => {
  const isProd = process.env.NODE_ENV === 'production';
  const currentJwtSecret = process.env.JWT_SECRET || '';
  const isUsingDefaultSecret = !currentJwtSecret || currentJwtSecret === DEFAULT_JWT_SECRET;

  if (isProd && isUsingDefaultSecret) {
    if (process.env.STRICT_ENV === 'true') {
      throw new Error('FATAL: JWT_SECRET must be set to a strong non-default value in production when STRICT_ENV=true.');
    }
    console.error('🚨 CRITICAL SECURITY WARNING: Using default JWT_SECRET in production mode! Set process.env.JWT_SECRET and STRICT_ENV=true on Render immediately.');
  }

  if (!process.env.WEBHOOK_SECRET) {
    console.warn('ℹ️ INFO: WEBHOOK_SECRET is empty. Bank webhook requests will strictly require authentication key.');
  }
};
