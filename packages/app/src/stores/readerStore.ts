import { create } from "zustand";
import { persist } from "zustand/middleware";
type ReaderPreferences = {
  fontSize: number;
  wrap: boolean;
  zoom: "fit" | "1" | "2";
};
export const useReaderStore = create<
  ReaderPreferences & { update: (value: Partial<ReaderPreferences>) => void }
>()(
  persist(
    (set) => ({
      fontSize: 13,
      wrap: false,
      zoom: "fit",
      update: (value) => set(value),
    }),
    {
      name: "gitpulse-reader",
      merge: (saved, current) => {
        const value = saved as Partial<ReaderPreferences> | undefined;
        return {
          ...current,
          fontSize:
            typeof value?.fontSize === "number"
              ? Math.max(12, Math.min(22, value.fontSize))
              : 13,
          wrap: value?.wrap === true,
          zoom: ["fit", "1", "2"].includes(value?.zoom || "")
            ? value!.zoom!
            : "fit",
        };
      },
    },
  ),
);
