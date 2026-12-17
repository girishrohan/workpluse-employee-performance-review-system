"use client";

import { AnimatePresence, motion, type Variants } from "framer-motion";

const hoverVariants: Variants = {
  hover: { scale: 1, opacity: 1 },
  rest: { scale: 0.95, opacity: 0 },
};

type Props = {
  enableHover?: boolean;
  type?: "spring" | "tween" | "keyframes";
  bounce?: number;
  duration?: number;
  children?: React.ReactNode;
};

export function AnimatedBackground({
  enableHover = false,
  type = "spring",
  bounce = 0.2,
  duration = 0.3,
  children,
}: Props) {
  return (
    <AnimatePresence mode="popLayout">
      <motion.span
        className="animate-bg"
        variants={hoverVariants}
        animate={enableHover ? "hover" : "rest"}
        transition={{ type, bounce, duration }}
        style={{ position: "absolute", inset: 0, borderRadius: "inherit", pointerEvents: "none" }}
      >
        {children}
      </motion.span>
    </AnimatePresence>
  );
}
