'use client';

import { useEffect } from 'react';
import { onSessionChange } from '@/lib/api';

/** Keeps every open tab on the same account and business. Renders nothing. */
export default function SessionSync() {
  useEffect(() => onSessionChange(() => window.location.reload()), []);
  return null;
}
