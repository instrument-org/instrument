import type React from "react";

import { useEffect, useRef, useState } from "react";

/**
 * An inline field for renaming something, which closes once `onSave` is
 * done; `onSave` has the new name showing by then, so the old one never
 * shows again between the two. A blank name is no name: Return keeps the
 * field open and leaving it puts the name back, unless `allowsBlank`, where
 * it is saved as `""`.
 */
export function useInlineRename({
  allowsBlank = false,
  onSave,
  value,
}: {
  allowsBlank?: boolean;
  onSave: (next: string) => Promise<void>;
  value: string;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(value);
  const [isSaving, setIsSaving] = useState(false);
  // Set at once, where `isSaving` waits for a render: the field Return
  // disables loses focus, and its blur would save a second time.
  const savingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  if (!isEditing && editValue !== value) {
    setEditValue(value);
  }

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const start = () => {
    setEditValue(value);
    setIsEditing(true);
  };

  const cancel = () => {
    setIsEditing(false);
    setEditValue(value);
  };

  const save = async ({ isLeaving = false } = {}) => {
    if (savingRef.current) {
      return;
    }
    const next = editValue.trim();
    if (!next && !allowsBlank) {
      if (isLeaving) {
        cancel();
      }
      return;
    }

    if (next === value) {
      setIsEditing(false);
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    if (await succeeds(() => onSave(next))) {
      setIsEditing(false);
    } else {
      setEditValue(value);
    }
    savingRef.current = false;
    setIsSaving(false);
  };

  return {
    cancel,
    inputProps: {
      disabled: isSaving,
      onBlur: () => {
        void save({ isLeaving: true });
      },
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
        setEditValue(e.target.value);
      },
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.nativeEvent.isComposing) {
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          void save();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        }
      },
      ref: inputRef,
      value: editValue,
    },
    isEditing,
    start,
  };
}

async function succeeds(run: () => Promise<void>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch {
    return false;
  }
}
