import { svg, type SVGTemplateResult } from "lit-html";
import type { PeerLink } from "@justus/core";
import { GLYPH_BOX, SCREEN_RECT, STAND_PATH } from "./computer-badge";

export interface DrawnFaceOptions {
  x: number;
  y: number;
  /** A person's circle has this radius; a computer's square is as wide as that circle is across. */
  radius: number;
  /** The link's state: the face takes `peer-face peer-face-<state>`. */
  state: PeerLink["state"];
  /** A computer of this person: a rounded square with the screen glyph, no initials. */
  isComputer: boolean;
  /** With `isComputer`: it is a phone that was added as one, and its glyph is a phone. */
  isPhone: boolean;
  /** A person's initials, drawn in the circle. Not drawn for a computer. */
  initials: string;
}

/** The screen glyph is this many drawing units across, centred on the face. */
const GLYPH_SIDE = 18;
/** Corner radius of a computer's square, in drawing units. */
const SQUARE_CORNER = 8;
const GLYPH_SCALE = GLYPH_SIDE / GLYPH_BOX;

/** A face of the Peers drawing: a person's circle with initials, or a computer's square with the screen glyph. */
export function drawnFace(options: DrawnFaceOptions): SVGTemplateResult {
  const face: FaceShape = {
    x: options.x,
    y: options.y,
    radius: options.radius,
    className: `peer-face peer-face-${options.state}`,
  };
  if (options.isComputer) return computerFaceOf(face);
  return personFaceOf({ ...face, initials: options.initials });
}

interface FaceShape {
  x: number;
  y: number;
  radius: number;
  className: string;
}

interface PersonFace extends FaceShape {
  initials: string;
}

interface ComputerFace {
  left: number;
  top: number;
  side: number;
  className: string;
  glyphTransform: string;
}

function personFaceOf(face: PersonFace): SVGTemplateResult {
  return svg`<circle
      class=${face.className}
      cx=${face.x}
      cy=${face.y}
      r=${face.radius}
    ></circle>
    <text class="peer-initials" x=${face.x} y=${face.y}>${face.initials}</text>`;
}

/** The square and the glyph's placement, computed here so the template holds no arithmetic. */
function computerFaceOf(face: FaceShape): SVGTemplateResult {
  const glyphLeft = face.x - GLYPH_SIDE / 2;
  const glyphTop = face.y - GLYPH_SIDE / 2;
  const computer: ComputerFace = {
    left: face.x - face.radius,
    top: face.y - face.radius,
    side: face.radius * 2,
    className: face.className,
    glyphTransform: `translate(${glyphLeft} ${glyphTop}) scale(${GLYPH_SCALE})`,
  };
  return svg`<rect
      class=${computer.className}
      data-computer-face
      x=${computer.left}
      y=${computer.top}
      width=${computer.side}
      height=${computer.side}
      rx=${SQUARE_CORNER}
    ></rect>
    <g
      class="peer-computer-glyph"
      data-computer-glyph
      fill="none"
      stroke-width="1.5"
      transform=${computer.glyphTransform}
    >
      <rect
        x=${SCREEN_RECT.x}
        y=${SCREEN_RECT.y}
        width=${SCREEN_RECT.width}
        height=${SCREEN_RECT.height}
        rx=${SCREEN_RECT.rx}
      ></rect>
      <path d=${STAND_PATH} stroke-linecap="round"></path>
    </g>`;
}
