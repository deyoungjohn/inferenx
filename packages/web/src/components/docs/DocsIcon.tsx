import {
  BadgeCheck, Blocks, BookOpen, Bot, Braces, CircleDollarSign, CircleHelp, Code, FileCode, GitMerge, GitPullRequest, Github, Globe,
  House, Image, KeyRound, Layers, List, type LucideIcon, MessageSquare, OctagonAlert, Plug, Receipt, Rocket, Route, Server, Shield,
  ShoppingCart, SquareTerminal, TriangleAlert, Undo2, Users, Sparkles, Wallet, Workflow,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  "badge-check": BadgeCheck, blocks: Blocks, "book-open": BookOpen, bot: Bot, braces: Braces, "circle-dollar-sign": CircleDollarSign,
  "circle-help": CircleHelp, code: Code, "file-code": FileCode, "git-merge": GitMerge, "git-pull-request": GitPullRequest, github: Github,
  globe: Globe, house: House, image: Image, "key-round": KeyRound, layers: Layers, list: List, "message-square": MessageSquare,
  "octagon-alert": OctagonAlert, plug: Plug, receipt: Receipt, rocket: Rocket, route: Route, server: Server, shield: Shield,
  "shopping-cart": ShoppingCart, "square-terminal": SquareTerminal, "triangle-alert": TriangleAlert, "undo-2": Undo2, users: Users,
  sparkles: Sparkles, wallet: Wallet, workflow: Workflow,
};

export function DocsIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] ?? BookOpen;
  return <Icon aria-hidden className={className} />;
}
