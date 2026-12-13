interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}

/**
 * iOS/macOS switch (HIG: 51×31pt track, systemGreen when on,
 * white knob with soft shadow). Knob travel 20pt.
 */
export function Switch({ checked, onChange, label }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 cursor-pointer ${
        checked ? 'bg-sysgreen' : 'bg-fill'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute top-[2px] left-[2px] h-[27px] w-[27px] rounded-full bg-white shadow-[0_2px_6px_rgba(0,0,0,0.25),0_0_1px_rgba(0,0,0,0.12)] transition-transform duration-200 ${
          checked ? 'translate-x-[20px]' : 'translate-x-0'
        }`}
      />
    </button>
  );
}
