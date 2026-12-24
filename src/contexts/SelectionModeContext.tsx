import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";

export type SelectionModeContextType = {
  /**
   * ホームまたはライブラリが複数選択モード中か。
   * AppTabs はこれを見てタブバーを隠す。
   */
  selectionModeActive: boolean;
  setSelectionModeActive: (active: boolean) => void;
};

const SelectionModeContext = createContext<SelectionModeContextType | undefined>(
  undefined,
);

export const SelectionModeProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [selectionModeActive, setSelectionModeActiveState] = useState(false);

  const setSelectionModeActive = useCallback((active: boolean) => {
    setSelectionModeActiveState(active);
  }, []);

  const value = useMemo<SelectionModeContextType>(
    () => ({ selectionModeActive, setSelectionModeActive }),
    [selectionModeActive, setSelectionModeActive],
  );

  return (
    <SelectionModeContext.Provider value={value}>
      {children}
    </SelectionModeContext.Provider>
  );
};

export const useSelectionMode = () => {
  const ctx = useContext(SelectionModeContext);
  if (!ctx) {
    throw new Error("useSelectionMode must be used within SelectionModeProvider");
  }
  return ctx;
};
