import { z } from "zod";

import { askMaps, mapsFlags, mapsHelper } from "../maps/ask-maps";
import { fastestOrder } from "../maps/fastest-order";
import { workDir } from "../work-dir";
import { getWorkspaceConfig } from "../workspace-config";
import { type CapabilityContext, defineCapability, type Where } from "./define";

/** Where the commands are: a Mac, in a build with the helper that asks MapKit. */
const WHERE: Where = {
  available: () => mapsHelper() !== undefined,
  platforms: ["darwin"],
};

/** As many places as Apple answers one search with. */
const SEARCH_CAP = 25;

/** As many trips as one command times: Apple answers about 50 a minute, and the helper waits out one minute. */
const MAX_TRIPS = 90;

/** Apple's own names for the kinds of place it knows, as MapKit spells them; it ignores any other without an error. */
const CATEGORIES = [
  "AnimalService",
  "Airport",
  "AmusementPark",
  "Aquarium",
  "ATM",
  "AutomotiveRepair",
  "Bakery",
  "Bank",
  "Beach",
  "Beauty",
  "Bowling",
  "Brewery",
  "Cafe",
  "Campground",
  "CarRental",
  "Castle",
  "ConventionCenter",
  "Distillery",
  "EVCharger",
  "FireStation",
  "FitnessCenter",
  "FoodMarket",
  "GasStation",
  "Golf",
  "Hiking",
  "Hospital",
  "Hotel",
  "Landmark",
  "Laundry",
  "Library",
  "Marina",
  "MiniGolf",
  "MovieTheater",
  "Museum",
  "MusicVenue",
  "NationalMonument",
  "NationalPark",
  "Nightlife",
  "Park",
  "Parking",
  "Pharmacy",
  "Planetarium",
  "Police",
  "PostOffice",
  "PublicTransport",
  "Restaurant",
  "Restroom",
  "School",
  "Skating",
  "Skiing",
  "Spa",
  "Stadium",
  "Store",
  "Swimming",
  "Tennis",
  "Theater",
  "University",
  "Winery",
  "Zoo",
] as const;

const PlaceSchema = z.object({
  address: z.string().nullable(),
  category: z.string().nullable(),
  /** Apple's Place ID, which names the place in any later command. */
  id: z.string().nullable(),
  latitude: z.number(),
  link: z.string(),
  longitude: z.number(),
  name: z.string().nullable(),
  phone: z.string().nullable(),
  timeZone: z.string().nullable(),
  website: z.string().nullable(),
});
type Place = z.output<typeof PlaceSchema>;

const FoundSchema = z.object({
  near: PlaceSchema,
  places: z.array(
    PlaceSchema.extend({
      meters: z.number().meta({ description: "From near, straight." }),
    }),
  ),
});

const RouteSchema = z.object({
  arrives: z.string(),
  departs: z.string(),
  from: PlaceSchema,
  link: z.string(),
  mode: z.string(),
  routes: z.array(
    z.object({
      halfway: z
        .object({ latitude: z.number(), longitude: z.number() })
        .optional(),
      highways: z.boolean().optional(),
      meters: z.number(),
      minutes: z.number(),
      name: z.string().optional(),
      notices: z.array(z.string()).optional(),
      steps: z
        .array(z.object({ instruction: z.string(), meters: z.number() }))
        .optional(),
      tolls: z.boolean().optional(),
    }),
  ),
  to: PlaceSchema,
});

const TripSchema = z.object({
  from: z.string(),
  meters: z.number().nullable(),
  minutes: z.number().nullable(),
  to: z.string(),
});
const TimesSchema = z.object({
  places: z.array(PlaceSchema.extend({ asked: z.string() })),
  times: z.array(TripSchema),
});

const TravelFields = {
  arrive: z.string().optional().meta({
    description: "When to be there, in the destination's time zone.",
  }),
  avoid: z
    .array(z.enum(["tolls", "highways"]))
    .optional()
    .meta({ description: "tolls or highways; once for each." }),
  depart: z.string().optional().meta({
    description: "When to leave, in the starting place's time zone.",
  }),
  mode: z
    .enum(["driving", "walking", "cycling", "transit"])
    .default("driving")
    .meta({
      description:
        "driving when left out. transit answers only a time, no lines or stops, and only for the next month.",
    }),
};
type Travel = z.output<z.ZodObject<typeof TravelFields>>;

const placeField = (description: string) =>
  z.string().min(1).meta({ description });

/** The helper's flags for how and when to travel. */
function travelFlags({ arrive, avoid, depart, mode }: Partial<Travel>) {
  if (arrive !== undefined && depart !== undefined) {
    throw new Error("Give --depart or --arrive, not both.");
  }
  return mapsFlags({
    arrive,
    avoid: avoid?.length ? avoid.join(",") : undefined,
    depart,
    mode,
  });
}

/** When a set of trips was timed for, which its answer says: a time left out is now. */
function timedFor({ arrive, depart }: Partial<Travel>): string {
  return arrive !== undefined
    ? `arriving ${arrive}`
    : depart !== undefined
      ? `leaving ${depart}`
      : "leaving now";
}

async function travelTimes(
  from: string[],
  to: string[],
  travel: Partial<Travel>,
  ctx: CapabilityContext,
) {
  const trips = from.flatMap((start) => to.filter((end) => end !== start));
  if (trips.length > MAX_TRIPS) {
    throw new Error(
      `That is ${trips.length} trips to time; ${MAX_TRIPS} is the most at once. Leave out some places.`,
    );
  }
  return askMaps(
    ["travel-times", ...mapsFlags({ from, to }), ...travelFlags(travel)],
    TimesSchema,
    ctx.signal,
  );
}

function far(meters: number): string {
  const miles = `${(meters / 1609.344).toFixed(1)} mi`;
  return meters < 1000
    ? `${meters} m (${miles})`
    : `${(meters / 1000).toFixed(1)} km (${miles})`;
}

function named(place: Place): string {
  return [place.name, place.address].filter(Boolean).join(", ");
}

/** A place in two lines: what it is, then how to reach it. */
function placeText(place: Place & { meters?: number }): string {
  const at = `${place.latitude},${place.longitude}`;
  return [
    [
      place.name ?? at,
      ...(place.meters === undefined ? [] : [far(place.meters)]),
      ...(place.category === null ? [] : [place.category]),
      ...(place.id === null ? [at] : [place.id]),
    ].join(" · "),
    `  ${[
      place.address ?? "no address",
      place.phone ?? "no phone",
      place.website ?? "no website",
    ].join(" · ")}`,
  ].join("\n");
}

export const mapsSearch = defineCapability({
  input: z.object({
    category: z
      .array(z.enum(CATEGORIES))
      .optional()
      .meta({
        description: `Only this kind, once for each, which hides the rest: a pub that serves dinner is Nightlife, not Restaurant. One of ${CATEGORIES.join(", ")}.`,
      }),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(SEARCH_CAP)
      .default(SEARCH_CAP)
      .meta({
        description: `At most this many, ${SEARCH_CAP} when left out and at most.`,
      }),
    near: placeField("The place to look around."),
    within: z.coerce.number().int().positive().optional().meta({
      description:
        "Only places at most this many meters away. Without it Apple looks farther out when there are few.",
    }),
    words: z.string().optional(),
  }),
  name: "maps.search",
  output: FoundSchema,
  async run({ category, limit, near, within, words }, ctx) {
    if (words === undefined && !category?.length) {
      throw new Error("Say what to look for, in words, --category, or both.");
    }
    return askMaps(
      [
        "places",
        ...mapsFlags({
          categories: category?.length ? category.join(",") : undefined,
          limit,
          near,
          search: words,
          within,
        }),
      ],
      FoundSchema,
      ctx.signal,
    );
  },
  summary:
    "Places near a place, each with its address, phone, website, category and straight-line distance.",
  surfaces: {
    cli: {
      help: `The words are what to look for: coffee, hardware store, IKEA. Apple matches them loosely and lists
its best match first, not the nearest, and "open now", "cheap", "best" or "dog friendly" filter nothing.
Skip what isn't one, and check a listing with no category and no website before naming it: some are stale.
A walk is longer than the distance here, so time it with \`maps times\`.`,
      positional: ["words"],
      rest: true,
      words: ["maps", "search"],
    },
    script: { positional: ["words"] },
  },
  text: ({ near, places }) =>
    [
      `Near ${named(near)}:`,
      ...(places.length === 0
        ? ["Apple Maps found nothing there."]
        : places.map((place) => placeText(place))),
      ...(places.length >= SEARCH_CAP
        ? [
            `${SEARCH_CAP} is the most Apple answers at once; a smaller area or other words may find more.`,
          ]
        : []),
    ].join("\n"),
  where: WHERE,
});

export const mapsPlace = defineCapability({
  input: z.object({
    places: z
      .array(z.string().min(1))
      .min(1)
      .max(20)
      .meta({ description: "Each in quotes." }),
  }),
  name: "maps.place",
  output: z.object({
    places: z.array(PlaceSchema.extend({ asked: z.string() })),
  }),
  async run({ places }, ctx) {
    const found = [];
    for (const asked of places) {
      const place = await askMaps(
        ["place", ...mapsFlags({ place: asked })],
        PlaceSchema,
        ctx.signal,
      );
      found.push({ ...place, asked });
    }
    return { places: found };
  },
  summary:
    "One or more places: address, coordinates, phone, website and time zone. Coordinates answer what is there.",
  surfaces: {
    cli: { help: "", positional: ["places"], words: ["maps", "place"] },
    script: { positional: ["places"] },
  },
  text: ({ places }) =>
    places
      .map((place) =>
        [
          placeText(place),
          `  ${place.latitude},${place.longitude} · ${place.timeZone ?? "no time zone"}`,
          `  ${place.link}`,
        ].join("\n"),
      )
      .join("\n"),
  where: WHERE,
});

export const mapsRoute = defineCapability({
  input: z.object({
    from: placeField("Where the trip starts."),
    to: placeField("Where it ends."),
    ...TravelFields,
    alternatives: z
      .boolean()
      .optional()
      .meta({ description: "Other routes too." }),
    steps: z.boolean().optional().meta({ description: "Every turn." }),
  }),
  name: "maps.route",
  output: RouteSchema,
  run: ({ alternatives, from, steps, to, ...travel }, ctx) =>
    askMaps(
      [
        "directions",
        ...mapsFlags({ alternatives, from, steps, to }),
        ...travelFlags(travel),
      ],
      RouteSchema,
      ctx.signal,
    ),
  summary:
    "How to get from one place to another and when to leave or arrive, with tolls, notices, the point halfway along, and a link that opens the route in Maps.",
  surfaces: { cli: { help: "", words: ["maps", "route"] }, script: {} },
  text: ({ arrives, departs, from, link, mode, routes, to }) =>
    [
      `From ${named(from)}`,
      `To ${named(to)}`,
      `${mode}, leaving ${departs}, arriving ${arrives}`,
      ...routes.flatMap((route) => [
        [
          `${route.minutes} min`,
          far(route.meters),
          ...(route.name ? [`by ${route.name}`] : []),
          ...(route.tolls ? ["tolls"] : []),
          ...(route.halfway
            ? [`halfway ${route.halfway.latitude},${route.halfway.longitude}`]
            : []),
        ].join(" · "),
        ...(route.notices ?? []).map((notice) => `  ${notice}`),
        ...(route.steps ?? []).map(
          (step, index) =>
            `  ${index + 1}. ${step.instruction} (${far(step.meters)})`,
        ),
      ]),
      "Link the user to it in your reply. This opens it in Maps:",
      link,
    ].join("\n"),
  where: WHERE,
});

/** The places a set of trips is between, by the words that named each: a name can settle on the wrong one. */
function settledText(places: z.output<typeof TimesSchema>["places"]): string {
  return [
    "Places:",
    ...places.map((place) => `  ${place.asked} = ${named(place)}`),
  ].join("\n");
}

export const mapsTimes = defineCapability({
  input: z.object({
    from: z.array(z.string().min(1)).min(1).meta({
      description: "A starting place; once for each.",
    }),
    to: z.array(z.string().min(1)).min(1).meta({
      description: "A destination; once for each.",
    }),
    ...TravelFields,
  }),
  name: "maps.times",
  output: TimesSchema.extend({ mode: z.string(), timed: z.string() }),
  run: async ({ from, to, ...travel }, ctx) => ({
    ...(await travelTimes(from, to, travel, ctx)),
    mode: travel.mode,
    timed: timedFor(travel),
  }),
  summary: `How long it takes from every starting place to every destination: which of several is quickest, or fair to two people. ${MAX_TRIPS} trips at most.`,
  surfaces: { cli: { help: "", words: ["maps", "times"] }, script: {} },
  text: ({ mode, places, timed, times }) =>
    [
      `${mode}, ${timed}`,
      ...times.map(
        ({ from, meters, minutes, to }) =>
          `${from} -> ${to}: ${minutes === null || meters === null ? "no route" : `${minutes} min, ${far(meters)}`}`,
      ),
      settledText(places),
    ].join("\n"),
  where: WHERE,
});

export const mapsOrder = defineCapability({
  input: z.object({
    start: placeField("Where the day starts."),
    stop: z.array(z.string().min(1)).min(2).max(8).meta({
      description: "A place to stop at; once for each, 2 to 8 of them.",
    }),
    end: placeField(
      "Where it ends: the start again for a round trip. Without it the last stop is wherever is quickest.",
    ).optional(),
    depart: TravelFields.depart,
    mode: TravelFields.mode,
  }),
  name: "maps.order",
  output: z.object({
    legs: z.array(
      z.object({
        from: z.string(),
        meters: z.number(),
        minutes: z.number(),
        to: z.string(),
      }),
    ),
    /** Opens the whole route in Maps, which takes stops only when driving. */
    link: z.string().optional(),
    /** The picture of the route on a map, where one could be saved. */
    map: z.string().optional(),
    meters: z.number(),
    minutes: z.number(),
    mode: z.string(),
    /** Every place in the order visited, the start and any end included. */
    places: TimesSchema.shape.places,
    timed: z.string(),
  }),
  async run({ depart, end, mode, start, stop }, ctx) {
    const visits = [...new Set(stop)].filter(
      (each) => each !== start && each !== end,
    );
    const { places, times } = await travelTimes(
      [start, ...visits],
      [...visits, ...(end === undefined ? [] : [end])],
      { depart, mode },
      ctx,
    );
    const trips = new Map(
      times.map((trip) => [JSON.stringify([trip.from, trip.to]), trip]),
    );
    const trip = (from: string, to: string) =>
      trips.get(JSON.stringify([from, to]));
    const order = fastestOrder({
      end,
      minutes: (from, to) => trip(from, to)?.minutes ?? Infinity,
      start,
      stops: visits,
    });
    if (order === undefined) {
      throw new Error(
        `Apple Maps has no ${mode} route that reaches every stop. \`maps times\` says which it can't reach.`,
      );
    }
    const legs = order.slice(1).flatMap((to, index) => {
      const found = trip(order[index] ?? start, to);
      return found?.minutes == null || found.meters === null
        ? []
        : [{ ...found, meters: found.meters, minutes: found.minutes }];
    });
    const visited = order.flatMap(
      (asked) => places.find((place) => place.asked === asked) ?? [],
    );
    return {
      legs,
      link: mode === "driving" ? drivingLink(visited) : undefined,
      map: await orderPicture(visited, mode, ctx),
      meters: legs.reduce((sum, { meters }) => sum + meters, 0),
      minutes: legs.reduce((sum, { minutes }) => sum + minutes, 0),
      mode,
      places: visited,
      timed: timedFor({ depart }),
    };
  },
  summary:
    "The order to visit several stops in that takes the least travel, with each leg, links that open it in Maps, and a map of it to show in your reply.",
  surfaces: {
    cli: {
      help: "It doesn't know when a stop is open or how long it takes, and times every leg for the hour the day starts.",
      words: ["maps", "order"],
    },
    script: {},
  },
  text: ({ legs, link, map, meters, minutes, mode, places, timed }) =>
    [
      `${mode}, ${timed}: ${minutes} min, ${far(meters)} in all, stops not included`,
      ...wayLines(places, (index, place) => {
        const leg = legs[index - 1];
        const time = leg ? ` · ${leg.minutes} min, ${far(leg.meters)}` : "";
        return link === undefined ? `${time}\n  ${place.link}` : time;
      }),
      ...(link === undefined
        ? [
            `Link each stop's name in your reply to its address above, which opens it in Maps. Maps can't open a ${mode} route with several stops, so don't link one.`,
          ]
        : [
            "Link the user to the whole route in your reply. This opens it in Maps:",
            link,
          ]),
      ...(map === undefined
        ? []
        : [
            "A map of it, its pins numbered as above, is part of the answer. The user sees it as a picture where your reply has this:",
            `\`\`\`files\n${map}\n\`\`\``,
          ]),
    ].join("\n"),
  where: WHERE,
});

const isSamePlace = (one: Place, other: Place) =>
  one.latitude === other.latitude && one.longitude === other.longitude;

/** The places of a way, numbered as the pins of its picture are: the start has none, and neither does a return to it. */
function wayLines(
  places: Place[],
  after: (index: number, place: Place) => string = () => "",
): string[] {
  const [start] = places;
  return places.map((place, index) => {
    const label =
      index === 0
        ? "Start: "
        : start !== undefined && isSamePlace(place, start)
          ? "Back to "
          : `${index}. `;
    return `${label}${named(place)}${after(index, place)}`;
  });
}

/**
 * A link that opens a drive through the places, in order, in Maps, which keeps
 * only the first leg of a walk or a ride. Each place is its name and the Place
 * ID that settles which one, without its address: a long link is one a model
 * miscopies.
 */
function drivingLink(places: Place[]): string {
  const query: string[] = [];
  const add = (name: string, value: string) =>
    query.push(`${name}=${encodeURIComponent(value)}`);
  for (const [index, place] of places.entries()) {
    const role =
      index === 0
        ? "source"
        : index === places.length - 1
          ? "destination"
          : "waypoint";
    add(
      role,
      place.id === null || place.name === null
        ? `${place.latitude},${place.longitude}`
        : place.name,
    );
    if (place.id !== null) {
      add(`${role}-place-id`, place.id);
    }
  }
  add("mode", "driving");
  return `https://maps.apple.com/directions?${query.join("&")}`;
}

/** How long an order waits for its picture: long enough to draw one, not to wait out Apple's limit. */
const ORDER_PICTURE_MS = 15_000;

/**
 * A picture of an order of stops, or none where it can't be saved: the order
 * is the answer. It goes in the chat's work folder wherever the shell is,
 * since nobody asked for a file, and a map a reply shows has to last longer
 * than a temporary folder.
 */
async function orderPicture(
  places: Place[],
  mode: string,
  ctx: CapabilityContext,
): Promise<string | undefined> {
  const signals = [AbortSignal.timeout(ORDER_PICTURE_MS)];
  if (ctx.signal) {
    signals.push(ctx.signal);
  }
  try {
    const { file } = await savePicture(
      {
        folder: workDir(ctx.chatId),
        mode,
        places: places.map(
          ({ id, latitude, longitude }) => id ?? `${latitude},${longitude}`,
        ),
      },
      { ...ctx, signal: AbortSignal.any(signals) },
    );
    return file;
  } catch (error) {
    ctx.signal?.throwIfAborted();
    // Apple turning a map away is expected; an answer that can't be read is a bug.
    if (error instanceof SyntaxError || error instanceof z.ZodError) {
      getWorkspaceConfig().captureException(error);
    }
    return undefined;
  }
}

/** Saves a map of the places, with the route through them where there is a mode. */
async function savePicture(
  {
    folder,
    ...flags
  }: {
    folder: string;
    mode?: string;
    places: string[];
    satellite?: boolean;
    traffic?: boolean;
  },
  ctx: CapabilityContext,
) {
  return askMaps(
    [
      "map",
      ...mapsFlags({ folder: await ctx.writableFolder(folder), ...flags }),
    ],
    z.object({ file: z.string(), places: z.array(PlaceSchema) }),
    ctx.signal,
  );
}

const FolderField = z.string().min(1).default(".").meta({
  description: "The folder the PNG goes in; the current one when left out.",
});

export const mapsPicture = defineCapability({
  input: z.object({
    folder: FolderField,
    mode: z.enum(["driving", "walking", "cycling"]).optional().meta({
      description:
        "Draws one route from the first place through the rest, traveled this way. Leave it out for places to choose between.",
    }),
    places: z.array(z.string().min(1)).min(1).max(20),
    satellite: z.boolean().optional().meta({
      description: "Seen from above, with street names.",
    }),
    traffic: z.boolean().optional().meta({ description: "Traffic now." }),
  }),
  name: "maps.picture",
  output: z.object({
    file: z.string(),
    mode: z.string().optional(),
    places: z.array(PlaceSchema),
  }),
  run: async (picture, ctx) => ({
    ...(await savePicture(picture, ctx)),
    mode: picture.mode,
  }),
  summary:
    "Saves a picture of a map with a numbered pin on each place, in the order given.",
  surfaces: {
    cli: { help: "", positional: ["places"], words: ["maps", "picture"] },
    script: { positional: ["places"] },
  },
  text: ({ file, mode, places }) =>
    [
      `Saved ${file}, with these pins:`,
      ...(mode === undefined
        ? places.map((place, index) => `${index + 1}. ${named(place)}`)
        : wayLines(places)),
      "The user sees it only where your reply lists the file in a files fence. Number the places in the reply as the pins are.",
    ].join("\n"),
  where: WHERE,
});

export const mapsStreet = defineCapability({
  input: z.object({
    folder: FolderField,
    place: placeField("The place."),
  }),
  name: "maps.street",
  output: z.object({ file: z.string(), place: PlaceSchema }),
  run: async ({ folder, place }, ctx) =>
    askMaps(
      [
        "look-around",
        ...mapsFlags({ folder: await ctx.writableFolder(folder), place }),
      ],
      z.object({ file: z.string(), place: PlaceSchema }),
      ctx.signal,
    ),
  summary:
    "Saves a photo taken from the street in front of a place, from Look Around, which many cities have and most small towns don't.",
  surfaces: {
    cli: {
      help: "",
      positional: ["place"],
      rest: true,
      words: ["maps", "street"],
    },
    script: { positional: ["place"] },
  },
  text: ({ file, place }) => `Saved ${file}\nThe street at ${named(place)}`,
  where: WHERE,
});
