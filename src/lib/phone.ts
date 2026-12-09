/** Validate a 10-digit Indian mobile number after removing common separators. */
export function isValidIndianPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  return /^[6-9]\d{9}$/.test(digits);
}

