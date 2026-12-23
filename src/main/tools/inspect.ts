import type { Area, InspectedLayer } from "@shared/editor";

export function rectangle(area: Area | null) {
  if (!area) return null;
  const [x, y, width, height] = area;
  return { x, y, width, height };
}

const describeLayer = ({ id, name, kind, visible, opacity, blend, bounds }: InspectedLayer, group: number | undefined) => ({
  id,
  name,
  kind,
  bounds: rectangle(bounds),
  ...(visible ? {} : { visible }),
  ...(opacity === 1 ? {} : { opacity }),
  ...(blend === "Normal" ? {} : { blend }),
  ...(group === undefined ? {} : { group }),
});

export const layerList = (layers: InspectedLayer[], group?: number): ReturnType<typeof describeLayer>[] =>
  layers.flatMap((layer) => [describeLayer(layer, group), ...layerList(layer.children ?? [], layer.id)]);
