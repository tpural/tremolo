import { createContext } from "react";

/** ThemeContext is the effective theme, "light" or "dark", for components that draw with canvas. */
export const ThemeContext = createContext("light");

/** ExpandedContext is true inside a panel opened to fill the screen, so charts can draw taller. */
export const ExpandedContext = createContext(false);
