import { SystemThemeIcon } from "@/client/components/icons/system-theme-icon";
import { useTheme } from "@/client/components/theme-provider";
import { MoonIcon } from "@phosphor-icons/react/Moon";
import { SunIcon } from "@phosphor-icons/react/Sun";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";

const THEMES = [
  { icon: SunIcon, name: "Light", value: "light" },
  { icon: MoonIcon, name: "Dark", value: "dark" },
  { icon: SystemThemeIcon, name: "System", value: "system" },
] as const;

/**
 * The theme as three choices side by side, the one in use raised: there are
 * only three, so none is behind a menu. The arrow keys move between them.
 */
export function ThemeSegments() {
  const { setTheme, theme } = useTheme();
  return (
    <RadioGroupPrimitive.Root
      aria-label="Theme"
      className="inline-flex h-8 shrink-0 items-center rounded-lg bg-foreground/6 p-0.5 text-sm"
      onValueChange={(value) => {
        const picked = THEMES.find((option) => option.value === value);
        if (picked) {
          setTheme(picked.value);
        }
      }}
      orientation="horizontal"
      value={theme}
    >
      {THEMES.map(({ icon: Icon, name, value }) => (
        <RadioGroupPrimitive.Item
          className="flex h-7 items-center gap-1.5 rounded-md px-2.5 text-muted-foreground outline-none hover:text-foreground focus-visible:outline-[3px] focus-visible:outline-ring/50 focus-visible:[outline-style:solid] data-[state=checked]:bg-card data-[state=checked]:font-medium data-[state=checked]:text-foreground data-[state=checked]:shadow-xs dark:data-[state=checked]:bg-white/12"
          key={value}
          value={value}
        >
          <Icon className="size-3.5" />
          {name}
        </RadioGroupPrimitive.Item>
      ))}
    </RadioGroupPrimitive.Root>
  );
}
