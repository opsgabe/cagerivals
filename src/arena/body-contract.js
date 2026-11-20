// Where a person's body ends up relative to their seat or standing spot, so
// that furniture and props built separately line up with the people.
//
// Coordinates are local to a station or seat: the origin is on the floor (or
// deck) under the person, +Y is up and +Z is the way they face.
// For a seated person the origin is the chair's origin, and `seatHeight`
// comes from CHAIR[kind].seatHeight in chairs.js.

export const BODY = {
  seated: {
    headAboveSeat: 0.8, // centre of the head, above the top of the cushion
    headForward: 0.02,
    shoulderAboveSeat: 0.58,
    shoulderHalfWidth: 0.2,
    kneeForward: 0.42, // knees sit this far in front of the chair origin
    footForward: 0.5,
    // Hands resting on a desk top in front of the person.
    deskHandHeight: 0.76,
    deskHandForward: 0.42,
    deskHandHalfSpread: 0.16,
  },
  standing: {
    height: 1.74,
    headHeight: 1.62, // centre of the head, above the feet
    shoulderHeight: 1.44,
    shoulderHalfWidth: 0.2,
    // Hands held forward on equipment, such as a broadcast camera's handles.
    gripHeight: 1.22,
    gripForward: 0.36,
    gripHalfSpread: 0.17,
    eyeHeight: 1.64,
  },
  headRadius: 0.105,
};
