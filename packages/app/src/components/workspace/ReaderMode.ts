import { createContext, useContext } from "react";
export const ReaderMode = createContext({
  focus: false,
  setFocus: (_value: boolean) => {},
});
export const useReaderMode = () => useContext(ReaderMode);
