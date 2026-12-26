import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, Search, X } from 'lucide-react';
import type { LocationOption } from '../../lib/indiaLocations';

interface SearchableSelectProps {
  label: string;
  placeholder: string;
  searchPlaceholder: string;
  noResultsText: string;
  clearAriaLabel: string;
  options: LocationOption[];
  value: string;
  onChange: (value: string, option?: LocationOption) => void;
  disabled?: boolean;
  loading?: boolean;
  loadingText?: string;
  pinnedLastOption?: LocationOption;
  hint?: string;
}

export function SearchableSelect({
  label,
  placeholder,
  searchPlaceholder,
  noResultsText,
  clearAriaLabel,
  options,
  value,
  onChange,
  disabled = false,
  loading = false,
  loadingText,
  pinnedLastOption,
  hint,
}: SearchableSelectProps) {
  const id = useId();
  const listboxId = `${id}-listbox`;
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const filteredOptions = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const base = normalized
      ? options.filter((opt) => opt.label.toLowerCase().includes(normalized))
      : options;
    if (pinnedLastOption) {
      return [...base, pinnedLastOption];
    }
    return base;
  }, [options, query, pinnedLastOption]);

  const selectedLabel = useMemo(() => {
    if (!value) {
      return '';
    }
    if (pinnedLastOption && value === pinnedLastOption.value) {
      return pinnedLastOption.label;
    }
    return options.find((opt) => opt.value === value)?.label ?? '';
  }, [options, pinnedLastOption, value]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setActiveIndex(0);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !listRef.current) {
      return;
    }
    const activeEl = listRef.current.querySelector<HTMLLIElement>(
      `[data-index="${activeIndex}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, isOpen]);

  const handleSelect = (option: LocationOption) => {
    onChange(option.value, option);
    setIsOpen(false);
    setQuery('');
  };

  const handleToggle = () => {
    if (disabled || loading) {
      return;
    }
    setIsOpen((prev) => !prev);
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (disabled || loading) {
      return;
    }
    if (!isOpen) {
      if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        setIsOpen(true);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setIsOpen(false);
      setQuery('');
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => Math.min(prev + 1, Math.max(filteredOptions.length - 1, 0)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => Math.max(prev - 1, 0));
    } else if (event.key === 'Enter' && filteredOptions[activeIndex]) {
      event.preventDefault();
      handleSelect(filteredOptions[activeIndex]);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full" onKeyDown={handleKeyDown}>
      <label htmlFor={id} className="block text-sm font-medium text-slate-800 mb-1.5">
        {label}
      </label>

      <div className="relative">
        <button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-haspopup="listbox"
          disabled={disabled || loading}
          onClick={handleToggle}
          className={`flex items-center justify-between w-full min-h-[44px] px-3.5 py-2.5 text-left text-sm rounded-lg border transition-colors ${
            disabled || loading
              ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed'
              : isOpen
                ? 'bg-white border-navy-700 ring-2 ring-blue-100 text-slate-900'
                : 'bg-white border-slate-300 text-slate-900 hover:border-slate-400'
          }`}
        >
          <span className={`truncate pr-2 ${selectedLabel ? 'text-slate-900' : 'text-slate-500'}`}>
            {loading ? loadingText || placeholder : selectedLabel || placeholder}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronDown
                className={`w-4 h-4 text-slate-500 transition-transform duration-150 ${
                  isOpen ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            )}
          </span>
        </button>

        {value && !disabled && !loading && (
          <button
            type="button"
            aria-label={clearAriaLabel}
            onClick={(event) => {
              event.stopPropagation();
              onChange('');
              setQuery('');
            }}
            className="absolute right-9 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded-md transition-colors"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {hint && <p className="mt-1.5 text-xs text-slate-500">{hint}</p>}

      {isOpen && (
        <div className="absolute z-30 mt-1.5 w-full bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
          <div className="p-2 border-b border-slate-100 bg-slate-50/70">
            <div className="relative flex items-center">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActiveIndex(0);
                }}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="w-full h-9 pl-9 pr-3 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            className="max-h-60 overflow-y-auto py-1 divide-y divide-slate-50"
          >
            {filteredOptions.length === 0 ? (
              <li className="px-3.5 py-4 text-sm text-slate-500 text-center">{noResultsText}</li>
            ) : (
              filteredOptions.map((option, index) => {
                const isSelected = option.value === value;
                const isActive = index === activeIndex;
                const isPinned = pinnedLastOption && option.value === pinnedLastOption.value;
                return (
                  <li
                    key={option.value}
                    data-index={index}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => handleSelect(option)}
                    className={`flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm cursor-pointer transition-colors ${
                      isPinned ? 'border-t border-slate-200 bg-slate-50/60 font-medium' : ''
                    } ${
                      isActive
                        ? 'bg-slate-100 text-slate-900'
                        : isSelected
                          ? 'bg-blue-50/60 text-blue-900'
                          : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate">{option.label}</span>
                    {isSelected && (
                      <Check className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                    )}
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
