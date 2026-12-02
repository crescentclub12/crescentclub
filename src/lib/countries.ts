export interface CountryOption {
  code: string;
  name: string;
  dialCode: string;
  flag: string;
  minDigits: number;
  maxDigits: number;
  placeholder: string;
}

export const COUNTRIES: CountryOption[] = [
  { code: 'MA', name: 'Morocco', dialCode: '+212', flag: '🇲🇦', minDigits: 9, maxDigits: 9, placeholder: '6 12 34 56 78' },
  { code: 'US', name: 'United States', dialCode: '+1', flag: '🇺🇸', minDigits: 10, maxDigits: 10, placeholder: '415 555 0198' },
  { code: 'GB', name: 'United Kingdom', dialCode: '+44', flag: '🇬🇧', minDigits: 10, maxDigits: 10, placeholder: '7911 123456' },
  { code: 'FR', name: 'France', dialCode: '+33', flag: '🇫🇷', minDigits: 9, maxDigits: 9, placeholder: '6 12 34 56 78' },
  { code: 'DE', name: 'Germany', dialCode: '+49', flag: '🇩🇪', minDigits: 9, maxDigits: 12, placeholder: '151 23456789' },
  { code: 'AE', name: 'United Arab Emirates', dialCode: '+971', flag: '🇦🇪', minDigits: 9, maxDigits: 9, placeholder: '50 123 4567' },
  { code: 'ES', name: 'Spain', dialCode: '+34', flag: '🇪🇸', minDigits: 9, maxDigits: 9, placeholder: '612 34 56 78' },
  { code: 'IT', name: 'Italy', dialCode: '+39', flag: '🇮🇹', minDigits: 9, maxDigits: 11, placeholder: '312 345 6789' },
  { code: 'NL', name: 'Netherlands', dialCode: '+31', flag: '🇳🇱', minDigits: 9, maxDigits: 9, placeholder: '6 12345678' },
  { code: 'BE', name: 'Belgium', dialCode: '+32', flag: '🇧🇪', minDigits: 8, maxDigits: 9, placeholder: '470 12 34 56' },
  { code: 'CH', name: 'Switzerland', dialCode: '+41', flag: '🇨🇭', minDigits: 9, maxDigits: 9, placeholder: '78 123 45 67' },
  { code: 'CA', name: 'Canada', dialCode: '+1', flag: '🇨🇦', minDigits: 10, maxDigits: 10, placeholder: '416 555 0198' },
  { code: 'SA', name: 'Saudi Arabia', dialCode: '+966', flag: '🇸🇦', minDigits: 9, maxDigits: 9, placeholder: '50 123 4567' },
  { code: 'QA', name: 'Qatar', dialCode: '+974', flag: '🇶🇦', minDigits: 8, maxDigits: 8, placeholder: '3312 3456' },
  { code: 'KW', name: 'Kuwait', dialCode: '+965', flag: '🇰🇼', minDigits: 8, maxDigits: 8, placeholder: '5001 2345' },
  { code: 'EG', name: 'Egypt', dialCode: '+20', flag: '🇪🇬', minDigits: 9, maxDigits: 10, placeholder: '100 123 4567' },
  { code: 'TN', name: 'Tunisia', dialCode: '+216', flag: '🇹🇳', minDigits: 8, maxDigits: 8, placeholder: '20 123 456' },
  { code: 'DZ', name: 'Algeria', dialCode: '+213', flag: '🇩🇿', minDigits: 9, maxDigits: 9, placeholder: '551 23 45 67' },
  { code: 'PT', name: 'Portugal', dialCode: '+351', flag: '🇵🇹', minDigits: 9, maxDigits: 9, placeholder: '912 345 678' },
  { code: 'TR', name: 'Turkey', dialCode: '+90', flag: '🇹🇷', minDigits: 10, maxDigits: 10, placeholder: '532 123 4567' },
  { code: 'SE', name: 'Sweden', dialCode: '+46', flag: '🇸🇪', minDigits: 7, maxDigits: 10, placeholder: '70 123 45 67' },
  { code: 'NO', name: 'Norway', dialCode: '+47', flag: '🇳🇴', minDigits: 8, maxDigits: 8, placeholder: '412 34 567' },
  { code: 'DK', name: 'Denmark', dialCode: '+45', flag: '🇩🇰', minDigits: 8, maxDigits: 8, placeholder: '20 12 34 56' },
  { code: 'JP', name: 'Japan', dialCode: '+81', flag: '🇯🇵', minDigits: 9, maxDigits: 10, placeholder: '90 1234 5678' },
  { code: 'KR', name: 'South Korea', dialCode: '+82', flag: '🇰🇷', minDigits: 9, maxDigits: 11, placeholder: '10 1234 5678' },
  { code: 'AU', name: 'Australia', dialCode: '+61', flag: '🇦🇺', minDigits: 9, maxDigits: 9, placeholder: '412 345 678' },
  { code: 'BR', name: 'Brazil', dialCode: '+55', flag: '🇧🇷', minDigits: 10, maxDigits: 11, placeholder: '11 91234 5678' },
  { code: 'SG', name: 'Singapore', dialCode: '+65', flag: '🇸🇬', minDigits: 8, maxDigits: 8, placeholder: '8123 4567' },
  { code: 'NG', name: 'Nigeria', dialCode: '+234', flag: '🇳🇬', minDigits: 10, maxDigits: 10, placeholder: '802 123 4567' },
  { code: 'ZA', name: 'South Africa', dialCode: '+27', flag: '🇿🇦', minDigits: 9, maxDigits: 9, placeholder: '71 123 4567' },
];

export function getCountryByCode(code: string): CountryOption {
  return (
    COUNTRIES.find((c) => c.code === code.toUpperCase()) || COUNTRIES[0]
  );
}

export function stripLeadingTrunkZero(digits: string, dialCode: string): string {
  const cleanDial = dialCode.replace(/\D/g, '');
  let clean = digits.replace(/\D/g, '');
  if (clean.startsWith(cleanDial) && clean.length > cleanDial.length + 6) {
    clean = clean.slice(cleanDial.length);
  }
  if (clean.startsWith('0') && clean.length >= 9) {
    clean = clean.slice(1);
  }
  return clean;
}

export function formatNationalDigits(digits: string): string {
  const clean = digits.replace(/\D/g, '');
  return clean.replace(/(\d{3})(?=\d)/g, '$1 ').trim();
}

export function composeE164Phone(country: CountryOption, rawNational: string): string {
  const trimmed = rawNational.trim();
  if (trimmed.startsWith('+')) {
    return `+${trimmed.replace(/\D/g, '')}`;
  }
  const national = stripLeadingTrunkZero(trimmed, country.dialCode);
  return `${country.dialCode}${national}`;
}

export function validateInternationalPhone(
  country: CountryOption,
  rawNational: string
): { valid: boolean; e164: string; error?: string } {
  const trimmed = rawNational.trim();
  if (!trimmed) {
    return { valid: false, e164: '', error: 'Phone number is required.' };
  }

  // Allow user to paste a full +E.164 international number directly too
  if (trimmed.startsWith('+')) {
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) {
      return {
        valid: false,
        e164: '',
        error: 'Enter a valid international phone number (7–15 digits).',
      };
    }
    return { valid: true, e164: `+${digits}` };
  }

  const national = stripLeadingTrunkZero(trimmed, country.dialCode);
  if (national.length < country.minDigits || national.length > country.maxDigits) {
    return {
      valid: false,
      e164: '',
      error: `Enter a valid ${country.name} phone number (${country.minDigits}${
        country.maxDigits !== country.minDigits ? `–${country.maxDigits}` : ''
      } digits after ${country.dialCode}).`,
    };
  }
  return { valid: true, e164: `${country.dialCode}${national}` };
}
