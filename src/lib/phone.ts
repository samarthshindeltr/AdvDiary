/** Keep only ASCII digits from a phone input, capped at 10 Indian mobile digits. */
export function sanitizeIndianPhoneDigits(value: string): string {
  return value.replace(/\D/g, '').slice(0, 10);
}

/**
 * Normalize an existing stored phone value (e.g. "+91 98765 43210" or "09876543210")
 * into its 10-digit Indian mobile representation when editing legacy records.
 */
export function normalizeStoredIndianPhone(value?: string): string {
  if (!value) return '';
  const digits = value.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits.slice(0, 10);
}

/** Validate a 10-digit Indian mobile number (starts with 6-9, exactly 10 digits). */
export function isValidIndianPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  return /^[6-9]\d{9}$/.test(digits);
}


