import { animate, motion, useInView, useReducedMotion, type Variants } from "motion/react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";

const EASE_OUT = [0.16, 1, 0.3, 1] as const;
const VIEWPORT = { once: true, amount: 0.2 } as const;

const TAGS = { div: motion.div, li: motion.li, span: motion.span, ul: motion.ul, section: motion.section };

const RISE: Variants = {
  hidden: { opacity: 0, y: 28 },
  shown: { opacity: 1, y: 0, transition: { duration: 0.8, ease: EASE_OUT } },
};

/** Fades its content in and up when it is scrolled into view, once. */
export function Reveal({
  as = "div",
  delay = 0,
  children,
  className,
}: {
  as?: keyof typeof TAGS;
  delay?: number;
  children: ReactNode;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const Tag = TAGS[as] as typeof motion.div;
  return (
    <Tag
      className={className}
      initial={reduce ? false : { opacity: 0, y: 28 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={VIEWPORT}
      transition={{ duration: 0.8, ease: EASE_OUT, delay }}
    >
      {children}
    </Tag>
  );
}

/** Reveals its `RevealItem`s one after another. */
export function RevealGroup({
  as = "div",
  stagger = 0.09,
  children,
  className,
}: {
  as?: keyof typeof TAGS;
  stagger?: number;
  children: ReactNode;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const Tag = TAGS[as] as typeof motion.div;
  return (
    <Tag
      className={className}
      initial={reduce ? false : "hidden"}
      whileInView="shown"
      viewport={VIEWPORT}
      variants={{ shown: { transition: { staggerChildren: stagger } } }}
    >
      {children}
    </Tag>
  );
}

export function RevealItem({ as = "div", children, className }: { as?: keyof typeof TAGS; children: ReactNode; className?: string }) {
  const Tag = TAGS[as] as typeof motion.div;
  return <Tag className={className} variants={RISE}>{children}</Tag>;
}

/** A headline whose words rise one after another when the page opens. */
export function HeroTitle({ text, className }: { text: string; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <h1 className={className} aria-label={text}>
      {text.split(" ").map((word, i) => (
        <Fragment key={i}>
        <span aria-hidden className="inline-block overflow-hidden pb-[0.12em] -mb-[0.12em] align-bottom">
          <motion.span
            className="inline-block"
            initial={reduce ? false : { y: "110%", opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ duration: 0.9, ease: EASE_OUT, delay: 0.05 + i * 0.08 }}
          >
            {word}
          </motion.span>
        </span>{" "}
        </Fragment>
      ))}
    </h1>
  );
}

/** Counts up to the number at the start of `text` when seen. The rest of the text stays. */
export function CountUp({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true });
  const reduce = useReducedMotion();
  const target = Number(/^[\d,]+/.exec(text)?.[0].replaceAll(",", "") ?? "0");
  const rest = text.replace(/^[\d,]+/, "");
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!seen) return;
    if (reduce) return setShown(target);
    const run = animate(0, target, { duration: 1.4, ease: EASE_OUT, onUpdate: (n) => setShown(Math.round(n)) });
    return () => run.stop();
  }, [seen, target, reduce]);
  return (
    <span ref={ref} className="tabular-nums">
      <span className="sr-only">{text}</span>
      <span aria-hidden>{shown.toLocaleString()}{rest}</span>
    </span>
  );
}
