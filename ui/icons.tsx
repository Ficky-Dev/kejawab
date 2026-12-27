import React from "react";
const paths: Record<string, string> = {
  back: "M20 12H4m7-7-7 7 7 7",
  expand: "M14 4h6v6m0-6-6 6M10 20H4v-6m0 6 6-6",
  shrink: "M20 10h-6V4m0 6 6-6M4 14h6v6m0-6-6 6",
  sidebar: "M3 4h18v16H3zM9 4v16",
  menu: "M3 5h18M3 12h18M3 19h18",
  close: "M5 5l14 14M19 5L5 19",
  stop: "M6 6h12v12H6z",
  latest: "M12 4v16m-7-7 7 7 7-7",
  plus: "M12 4v16M4 12h16",
  Ask: "M3 4h18v13H9l-6 4z M7 9h10M7 13h5",
  Articles: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  Review: "M5 3h14v18H5z M8 12l3 3 5-6",
  Activity: "M3 12a9 9 0 1 0 3-6L3 9M3 4v5h5M12 7v5l4 2",
  Statistics: "M3 4v17h18M7 15l5-6 4 3 5-8",
  Reports: "M5 21V4q4-2 8 0t7 0v10q-3 2-7 0t-8 0",
  Questions: "M4 20V9M12 20V3m8 17v-7",
  Admin: "M8 12a4 4 0 1 0 0-8 4 4 0 1 0 0 8M1 21q0-7 7-7t7 7M16 9h7m-3.5-3.5v7",
  copy: "M9 9h12v12H9zM5 15H3V3h12v2",
  remove: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  up: "M7 10l5-8q4 0 2 7h5q3 0 2 4l-2 7H7zM7 10H3v10h4",
  search: "M17 17l5 5M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
  more: "M5 12h.3M12 12h.3M19 12h.3",
  send: "M12 20V4m-7 7 7-7 7 7",
  file: "M5 2h10l4 4v16H5zM14 2v5h5M9 12h6M9 16h4",
  person: "M4 21a8 7 0 0 1 16 0M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  date: "M3 5h18v16H3zM3 10h18M8 3v4M16 3v4",
  check: "M4 12l5 5L20 6",
};
export function Icon({ name }: { name: string }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="2"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path
        transform={name === "down" ? "rotate(180 12 12)" : undefined}
        d={paths[name === "down" ? "up" : name]}
      />
    </svg>
  );
}
