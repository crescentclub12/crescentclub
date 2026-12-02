import React from 'react';
import {
  COUNTRIES,
  formatNationalDigits,
  getCountryByCode,
  stripLeadingTrunkZero,
} from '../lib/countries.ts';

interface InternationalPhoneInputProps {
  countryCode: string;
  nationalPhone: string;
  onCountryChange: (code: string) => void;
  onPhoneChange: (val: string) => void;
  inputClassName?: string;
  selectClassName?: string;
  placeholder?: string;
  ariaLabel?: string;
}

export function InternationalPhoneInput({
  countryCode,
  nationalPhone,
  onCountryChange,
  onPhoneChange,
  inputClassName = '',
  selectClassName = '',
  placeholder,
  ariaLabel = 'Phone number',
}: InternationalPhoneInputProps) {
  const selected = getCountryByCode(countryCode);

  const handleNumberInput = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.startsWith('+')) {
      // Allow pasting full E.164 and auto-match country dial code if unambiguous
      const digitsOnly = trimmed.replace(/\D/g, '');
      const matched = COUNTRIES.find((c) =>
        digitsOnly.startsWith(c.dialCode.replace('+', ''))
      );
      if (matched) {
        onCountryChange(matched.code);
        const rest = digitsOnly.slice(matched.dialCode.replace('+', '').length);
        onPhoneChange(formatNationalDigits(rest));
        return;
      }
      onPhoneChange(`+${digitsOnly}`);
      return;
    }

    const clean = stripLeadingTrunkZero(raw, selected.dialCode);
    onPhoneChange(formatNationalDigits(clean));
  };

  return (
    <div className="flex gap-2">
      <select
        value={selected.code}
        onChange={(e) => onCountryChange(e.target.value)}
        aria-label="Country dialing code"
        className={`bg-[#09090C] border border-[#26262C] px-2.5 py-3 text-xs text-white focus:border-white focus:outline-none max-w-[138px] shrink-0 cursor-pointer ${selectClassName}`}
      >
        {COUNTRIES.map((country) => (
          <option key={country.code} value={country.code}>
            {country.flag} {country.dialCode} ({country.code})
          </option>
        ))}
      </select>

      <input
        type="tel"
        value={nationalPhone}
        onChange={(e) => handleNumberInput(e.target.value)}
        placeholder={placeholder || selected.placeholder}
        aria-label={ariaLabel}
        className={`flex-1 min-w-0 bg-[#09090C] border border-[#26262C] px-3.5 py-3 text-xs text-white tabular-nums placeholder:text-[#666670] focus:border-white focus:outline-none transition-colors ${inputClassName}`}
      />
    </div>
  );
}
