import {
  double,
  doubles,
  type FbxNode,
  int,
  ints,
  long,
  node,
  objectName,
  str,
} from "./fbx-writer.ts"

const GEOMETRY = 10
const MODELS = [20, 21]

const property = (name: string, type: string, value: number) =>
  node("P", [
    str(name),
    str(type),
    str(""),
    str(""),
    type === "int" ? int(value) : double(value),
  ])

/** A house-shaped prism (2 pentagons, 5 quads, one of them split) placed twice. */
export const housePrism: FbxNode[] = [
  node(
    "FBXHeaderExtension",
    [],
    [node("FBXVersion", [int(7400)]), node("Creator", [str("fixture")])],
  ),
  node("Creator", [str("fixture")]),
  node(
    "GlobalSettings",
    [],
    [
      node(
        "Properties70",
        [],
        [
          property("UpAxis", "int", 2),
          property("UnitScaleFactor", "double", 2.54),
        ],
      ),
    ],
  ),
  node(
    "Objects",
    [],
    [
      node(
        "Geometry",
        [long(GEOMETRY), objectName("Geometry", "House"), str("Mesh")],
        [
          node("Vertices", [
            doubles([
              0, 0, 0, 2, 0, 0, 2, 2, 0, 1, 3, 0, 0, 2, 0, 0, 0, 4, 2, 0, 4, 2,
              2, 4, 1, 3, 4, 0, 2, 4,
            ]),
          ]),
          node("PolygonVertexIndex", [
            ints([
              4, 3, 2, 1, -1, 5, 6, 7, 8, -10, 0, 1, 6, -6, 1, 2, 7, -7, 2, 3,
              8, -8, 3, 4, 9, -9, 4, 0, -6, 4, 5, -10,
            ]),
          ]),
        ],
      ),
      ...MODELS.map((id) =>
        node(
          "Model",
          [long(id), objectName("Model", `House${id}`), str("Mesh")],
          [node("Version", [int(232)])],
        ),
      ),
    ],
  ),
  node(
    "Connections",
    [],
    MODELS.flatMap((id) => [
      node("C", [str("OO"), long(id), long(0)]),
      node("C", [str("OO"), long(GEOMETRY), long(id)]),
    ]),
  ),
]
