export const tailwindPreset = {
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        ink: {
          DEFAULT: "rgb(var(--ink-rgb) / <alpha-value>)",
          light: "rgb(var(--ink-light-rgb) / <alpha-value>)",
        },
        muted: {
          DEFAULT: "rgb(var(--muted-rgb) / <alpha-value>)",
          light: "rgb(var(--muted-light-rgb) / <alpha-value>)",
          dark: "rgb(var(--muted-dark-rgb) / <alpha-value>)",
        },
        line: {
          DEFAULT: "rgb(var(--line-rgb) / <alpha-value>)",
          dark: "rgb(var(--line-dark-rgb) / <alpha-value>)",
        },
        paper: {
          DEFAULT: "rgb(var(--paper-rgb) / <alpha-value>)",
          pure: "rgb(var(--surface-rgb) / <alpha-value>)",
        },
        surface: "rgb(var(--surface-rgb) / <alpha-value>)",
        background: "rgb(var(--background-rgb) / <alpha-value>)",
        foreground: "rgb(var(--foreground-rgb) / <alpha-value>)",
        card: {
          DEFAULT: "rgb(var(--card-rgb) / <alpha-value>)",
          foreground: "rgb(var(--foreground-rgb) / <alpha-value>)",
        },
        popover: {
          DEFAULT: "rgb(var(--popover-rgb) / <alpha-value>)",
          foreground: "rgb(var(--foreground-rgb) / <alpha-value>)",
        },
        primary: {
          DEFAULT: "rgb(var(--primary-rgb) / <alpha-value>)",
          foreground: "#ffffff",
        },
        "muted-bg": "rgb(var(--muted-bg-rgb) / <alpha-value>)",
        green: {
          DEFAULT: "rgb(var(--green-rgb) / <alpha-value>)",
          hover: "rgb(var(--green-hover-rgb) / <alpha-value>)",
          dark: "rgb(var(--green-dark-rgb) / <alpha-value>)",
          light: "rgb(var(--green-light-rgb) / <alpha-value>)",
        },
        mint: {
          DEFAULT: "rgb(var(--mint-rgb) / <alpha-value>)",
          dark: "rgb(var(--mint-dark-rgb) / <alpha-value>)",
          light: "rgb(var(--mint-light-rgb) / <alpha-value>)",
        },
        gold: {
          DEFAULT: "rgb(var(--gold-rgb) / <alpha-value>)",
          hover: "rgb(var(--gold-hover-rgb) / <alpha-value>)",
          light: "rgb(var(--gold-light-rgb) / <alpha-value>)",
        },
        red: {
          DEFAULT: "rgb(var(--red-rgb) / <alpha-value>)",
          hover: "rgb(var(--red-hover-rgb) / <alpha-value>)",
          light: "rgb(var(--red-light-rgb) / <alpha-value>)",
        },
        blue: {
          DEFAULT: "rgb(var(--blue-rgb) / <alpha-value>)",
          hover: "rgb(var(--blue-hover-rgb) / <alpha-value>)",
          light: "rgb(var(--blue-light-rgb) / <alpha-value>)",
        },
        tag: {
          amberBg: "rgb(var(--tag-amber-bg-rgb) / <alpha-value>)",
          amberText: "rgb(var(--tag-amber-text-rgb) / <alpha-value>)",
          blueBg: "rgb(var(--tag-blue-bg-rgb) / <alpha-value>)",
          blueText: "rgb(var(--tag-blue-text-rgb) / <alpha-value>)",
          greenBg: "rgb(var(--tag-green-bg-rgb) / <alpha-value>)",
          greenText: "rgb(var(--tag-green-text-rgb) / <alpha-value>)",
          redBg: "rgb(var(--tag-red-bg-rgb) / <alpha-value>)",
          redText: "rgb(var(--tag-red-text-rgb) / <alpha-value>)",
        },
        toast: {
          bg: "rgb(var(--toast-bg-rgb) / <alpha-value>)",
          text: "rgb(var(--toast-text-rgb) / <alpha-value>)",
        },
        notice: {
          bg: "rgb(var(--notice-bg-rgb) / <alpha-value>)",
          border: "rgb(var(--notice-border-rgb) / <alpha-value>)",
          text: "rgb(var(--notice-text-rgb) / <alpha-value>)",
        },
      },
      fontFamily: {
        heading: ["var(--font-manrope)", "Manrope", "sans-serif"],
        body: ["var(--font-dm-sans)", "DM Sans", "sans-serif"],
        sans: ["var(--font-dm-sans)", "DM Sans", "sans-serif"],
      },
      borderRadius: {
        sm: "8px",
        md: "9px",
        lg: "10px",
        xl: "12px",
        squircle: "11px",
        pill: "20px",
      },
      boxShadow: {
        card: "0 1px 3px 0 rgba(23, 43, 39, 0.04), 0 1px 2px -1px rgba(23, 43, 39, 0.03)",
        floating: "0 10px 25px -5px rgba(23, 43, 39, 0.1), 0 8px 10px -6px rgba(23, 43, 39, 0.08)",
        modal: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)",
      },
    },
  },
  plugins: [],
};

export default tailwindPreset;
