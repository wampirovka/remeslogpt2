"use client";

import { useEffect, useState } from "react";

export default function LocalDate({ value }: { value: string }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const date = new Date(value);
  return <time dateTime={value}>{mounted ? date.toLocaleDateString("cs-CZ") : value.slice(0, 10)}</time>;
}
