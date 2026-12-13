// The authored how-to for the 51 Harambe movements (card t_9692af91, plan
// §4A/§7.2): the words Coach needs to answer "how do I do a Z Press" inside
// the app. Written fresh — setup, rep, finish, then two or three short cues.
// The vendor's card supplied the movement name, the per-movement setup
// authority and the muscle line; none of its prose is copied here.
//
// The demo link is the card's own clip, captured in the committed catalogue
// (docs/research/harambe-catalogue/exercises.json) — a drift test compares
// every URL back to that file, so an invented link cannot survive.
//
// Rows whose equipment carries a plate get the plate safety cue verbatim:
// stepping off a plate while bands are under tension is how this system bites.
//
// Applied at boot by applyExerciseGuides() — the migration only adds the
// columns, so the prose stays a reviewable TS file instead of escaped SQL.

import type { Db } from '../client';

export interface ExerciseGuideSeed {
  /** markdown ordered list, 3–5 steps in our own words */
  steps: string[];
  /** 2–3 short cues */
  cues: string[];
  demoUrl: string;
  demoSource: 'harambe_site';
  /** 'linked' = the catalogue URL only; the media pack flips rows it serves */
  demoMedia: 'linked';
}

/** Keyed by the library row's name — the same name 0012 inserted. */
export const EXERCISE_GUIDES: Readonly<Record<string, ExerciseGuideSeed>> = {
  'Back Squat': {
    steps: [
      'Loop the band under the plate and doubled over both ends of the bar, then set the bar on your upper back with the feet shoulder width on the plate',
      'Brace, sit down and back until the thighs reach level',
      'Drive the whole foot into the plate to stand',
    ],
    cues: [
      'Chest up, elbows down',
      'Knees track over the toes',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/0032dd763edf4073b009f612a65a2306/0032dd763edf4073b009f612a65a2306.HD-1080p-3.3Mbps-103109032.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Band Pull-Aparts': {
    steps: [
      'Take a handle in each hand at chest height with the arms long',
      'Pull the hands apart until the arms are straight out to the sides',
      'Return under control without letting the shoulders roll forward',
      'Never step off the plate while bands are under tension',
    ],
    cues: [
      'Lead with the pinkies',
      'Keep the shoulders down, away from the ears',
      'Stop widening once the arms are straight',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/d06b888bfdb947fab6308577dc10a0c8/d06b888bfdb947fab6308577dc10a0c8.HD-1080p-2.5Mbps-102467427.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Banded Kneeling Crunches': {
    steps: [
      'Anchor the band high, kneel facing away and bring a handle to each side of the head',
      'Crunch down, bringing the elbows toward the thighs',
      'Return slowly and keep the band loaded',
    ],
    cues: ['Move from the ribs, not the hips', 'Exhale on the crunch', 'Keep the neck long'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/a6fbf0a66258440f97be98954dfc5d2e/a6fbf0a66258440f97be98954dfc5d2e.HD-1080p-2.5Mbps-102463614.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Behind-the-Back Curls': {
    steps: [
      'Stand on the plate with the band behind you and a handle in each hand behind the hips, palms forward',
      'Curl to the chest and hold a beat',
      'Lower until the arms are long',
    ],
    cues: [
      'Elbows pinned to the sides',
      'Squeeze at the top',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/6f33e77a36314d658dfff9889d389d43/6f33e77a36314d658dfff9889d389d43.HD-1080p-2.5Mbps-103105515.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Bench Press': {
    steps: [
      'Lie on the bench with the band under the plate and doubled over the bar, hands just outside shoulder width',
      'Lower the bar to the chest with the elbows at about 45 degrees',
      'Press to lockout',
    ],
    cues: [
      'Shoulder blades back and down',
      'Stack the wrists over the elbows',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/48085e2b2f0b492dbc3f3dcc2c434d64/48085e2b2f0b492dbc3f3dcc2c434d64.HD-1080p-2.5Mbps-102463660.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  // also catalogued as: Bent Over Row
  'Bent Over Row': {
    steps: [
      'Hinge to about 45 degrees with the bar hanging at the knees',
      'Row the bar to the lower ribs',
      'Lower until the arms are long',
      'Never step off the plate while bands are under tension',
    ],
    cues: [
      'Hold the hinge, no torso heave',
      'Pull the elbows past the ribs',
      'Keep the neck in line with the spine',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/2e204c84ec1d4defb52771cda4208cfc/2e204c84ec1d4defb52771cda4208cfc.HD-1080p-2.5Mbps-102463753.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Bicep (Ferro) Curls': {
    steps: [
      'Set the arm bar and take the bar with the palms up',
      'Curl the bar to the chest, elbows high',
      'Lower under control',
      'Never step off the plate while bands are under tension',
    ],
    cues: [
      'Elbows stay where they started',
      'No swing from the hips',
      'Finishing with the hands closer to the shoulders',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/e11a5178e8e14e7193d1846f99140140/e11a5178e8e14e7193d1846f99140140.HD-1080p-2.5Mbps-103101906.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  // also catalogued as: Calf Raises
  'Calf Raises': {
    steps: [
      'Set the bar on the back or the handles at the sides and stand on the plate',
      'Rise onto the toes and pause',
      'Lower until the heels drop below the standing line',
    ],
    cues: [
      'Full stretch at the bottom',
      'Pause at the top',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/a6c7077bd08549339a38edef92ee1591/a6c7077bd08549339a38edef92ee1591.HD-1080p-2.5Mbps-102463828.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Chest Flies': {
    steps: [
      'Stand tall with a handle in each hand and the arms wide, a slight bend at the elbow',
      'Bring the handles together in front of the chest',
      'Open wide under control',
    ],
    cues: [
      'Hug a barrel',
      'Keep the elbow angle fixed',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/b2d0a62c45324eaeb21b3f221db96c4a/b2d0a62c45324eaeb21b3f221db96c4a.HD-1080p-2.5Mbps-102463860.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Close Grip Bench Press': {
    steps: [
      'Lie on the bench with the hands inside shoulder width on the bar',
      'Lower to the chest with the elbows close to the body',
      'Press to lockout',
    ],
    cues: [
      'Elbows tucked, not flared',
      'Wrists straight',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/0df81c7eb4504e988009bfbfb35e2c4a/0df81c7eb4504e988009bfbfb35e2c4a.HD-1080p-2.5Mbps-102463916.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Copenhagen Adductor': {
    steps: [
      'Set up in a side plank with the top leg resting on a bench or bar and the bottom leg free',
      'Lift the hips and squeeze the top leg down into the support',
      'Hold, or lower and repeat',
    ],
    cues: [
      'Hips level, no sag',
      'Squeeze the inner thigh, not the low back',
      'Stop if the hip pinches',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/8eb5bb3b101b40b4a11f0b792048460b/8eb5bb3b101b40b4a11f0b792048460b.HD-1080p-2.5Mbps-102463957.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Curtsey Lunge': {
    steps: [
      'Set the bar on the upper back and stand tall',
      'Step one leg behind and across the body, then drop the back knee',
      'Push back to standing',
    ],
    cues: [
      'Front knee stays over the foot',
      'Stand tall between reps',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/07bff0c5f7e64a4d977c7cc314e91b22/07bff0c5f7e64a4d977c7cc314e91b22.HD-1080p-2.5Mbps-103101795.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  Deadlift: {
    steps: [
      'Stand on the plate with the bar at mid-shin and hinge to take the bar',
      'Stand by pushing the floor away, the bar riding the legs',
      'Lower with a hinge, chest up',
    ],
    cues: [
      'Bar stays against the legs',
      'Back flat, chest proud',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/617f1bfb2c7d428e9d13f9b383f7ccf2/617f1bfb2c7d428e9d13f9b383f7ccf2.HD-1080p-2.5Mbps-103101838.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Drag Curl': {
    steps: [
      'Take the bar with the palms up and the elbows slightly behind the torso',
      'Drag the bar up the body to the chest as the elbows travel back',
      'Lower the same path',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Elbows travel behind you', 'Keep the bar on the body', 'No shoulder shrug'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/f0f7df6a337c4235a12cd57f5fe5abcf/f0f7df6a337c4235a12cd57f5fe5abcf.HD-1080p-2.5Mbps-103751599.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Face Pulls': {
    steps: [
      'Stand tall with the bar at face height and the arms long',
      'Pull toward the forehead, elbows high and wide',
      'Return under control',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Elbows above the wrists', 'Finish with the hands beside the ears', 'Ribs down'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/df00093531e74a93abdc65162b423ae7/df00093531e74a93abdc65162b423ae7.HD-1080p-2.5Mbps-102464096.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  // also catalogued as: Front Raises
  'Front Raises': {
    steps: [
      'Stand with the arms long in front of the thighs holding the bar or the handles',
      'Raise the arms to shoulder height',
      'Lower under control',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['No swing from the hips', 'Stop at shoulder height', 'Keep the elbows soft'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/b7e5618732e249a1ab1ddb168f916709/b7e5618732e249a1ab1ddb168f916709.HD-1080p-2.5Mbps-103751650.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Front Squat': {
    steps: [
      'Rack the bar on the front delts with the elbows high',
      'Squat to the thighs level, staying upright',
      'Stand by driving the floor away',
    ],
    cues: [
      'Elbows up throughout',
      'Stay tall, chest over the plate',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/da5b9d029d294308a11357fdc20d866c/da5b9d029d294308a11357fdc20d866c.HD-1080p-2.5Mbps-103101956.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Good Morning': {
    steps: [
      'Set the bar on the upper back with soft knees',
      'Hinge forward until the torso nears parallel to the floor',
      'Stand by driving the hips forward',
    ],
    cues: [
      'Push the hips back',
      'Back flat, never rounded',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/1be564e0dd204703bd8cc42e47047693/1be564e0dd204703bd8cc42e47047693.HD-720p-1.6Mbps-102466674.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Landmine Rows': {
    steps: [
      'Take a staggered stance and one handle, the other hand braced',
      'Pull the handle to the hip, elbow past the ribs',
      'Lower until the arm is long',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Pull with the elbow, not the hand', 'No rotation of the torso', 'Chest stays up'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/9d5c544f3ce94e0a84ed4a77f2294148/9d5c544f3ce94e0a84ed4a77f2294148.HD-720p-1.6Mbps-102466483.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Lateral Raises': {
    steps: [
      'Stand with the arms at the sides, a handle in each hand',
      'Raise the arms out to shoulder height',
      'Lower under control',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Lead with the elbows', 'Stop at shoulder height', 'No shrug'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/49108174ed3c496eabb5c1da7c149769/49108174ed3c496eabb5c1da7c149769.HD-1080p-3.3Mbps-103108307.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  Lunges: {
    steps: [
      'Stand tall with the handles at the sides',
      'Step forward and drop the back knee toward the floor',
      'Push through the front foot to stand',
    ],
    cues: [
      'Front shin stays vertical',
      'Trunk tall, no lean',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/d12d02c9ddaa4101a181bfcfef91d35a/d12d02c9ddaa4101a181bfcfef91d35a.HD-720p-1.6Mbps-102466592.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Lying Overhead Tricep Extension': {
    steps: [
      'Lie on the back with the upper arms vertical and the bar or handles overhead',
      'Extend the forearms overhead until the arms are straight',
      'Return until the forearms are beside the head',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Elbows stay narrow', 'Move only the forearms', 'Ribs down'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/a3742a3df1a74b6393944f3966996c92/a3742a3df1a74b6393944f3966996c92.HD-1080p-2.5Mbps-102464275.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Narrow Angled Front Squat': {
    steps: [
      'Set the bar on the front delts with the feet close and the toes slightly out',
      'Squat down between the knees, staying upright',
      'Stand by driving the floor away',
    ],
    cues: [
      'Knees track over the toes',
      'Elbows high',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/a5de1a316c5145dc90bfb3426db4326c/a5de1a316c5145dc90bfb3426db4326c.HD-1080p-2.5Mbps-102464340.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'One-Arm (Arnold) Curls': {
    steps: [
      'Take one handle with the palm facing in and the elbow pinned',
      'Curl up and rotate the palm to face you at the top',
      'Lower and unwind the twist',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Elbow stays put', 'Twist at the top, not the shoulder', 'Control the lower'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/1af2eec8c0e34f08aba5862ba5a6a7fc/1af2eec8c0e34f08aba5862ba5a6a7fc.HD-1080p-2.5Mbps-103751555.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'One-Arm Face Pulls': {
    steps: [
      'Stand side-on to the door anchor with one handle at face height',
      'Pull the handle to the forehead, elbow high and wide',
      'Return under control',
    ],
    cues: ['Elbow above the wrist', 'Torso still, no lean back', 'Keep the shoulder down'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/f75b2cf0a7c44062819eb2030b9a6c75/f75b2cf0a7c44062819eb2030b9a6c75.HD-1080p-2.5Mbps-102464378.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'One-Arm Overhead Tricep Extension': {
    steps: [
      'Take one handle overhead, the elbow pointing at the ceiling',
      'Extend the arm until it is straight',
      'Lower behind the head under control',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Elbow points up', 'Ribs down, no arch', 'Keep the shoulder stacked over the hip'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/31149659ad9b46da978544948b5d67d2/31149659ad9b46da978544948b5d67d2.HD-1080p-2.5Mbps-104527664.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'One-Arm Pulldowns': {
    steps: [
      'Kneel below the door anchor with one handle, the arm long overhead',
      'Pull the handle down to the shoulder, elbow to the ribs',
      'Return slowly overhead',
    ],
    cues: ['Pull with the elbow', 'Do not lean back', 'Keep the opposite shoulder square'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/ad73ce7cbc0a42528455f39972cfe83c/ad73ce7cbc0a42528455f39972cfe83c.HD-1080p-2.5Mbps-102464410.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'One-Leg Calf Raises': {
    steps: [
      'Stand on the plate on one foot with the handles for balance',
      'Rise onto the toes and pause',
      'Lower until the heel drops below the standing line',
    ],
    cues: [
      'Hips square',
      'Full stretch at the bottom',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/4183fc1daf90438f825fcb1eccfb05ca/4183fc1daf90438f825fcb1eccfb05ca.HD-1080p-2.5Mbps-102464434.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'One-Leg Romanian Deadlifts': {
    steps: [
      'Balance on one leg with the bar hanging, the other leg trailing',
      'Hinge back until the torso nears parallel, bar riding the standing leg',
      'Stand by driving the hips forward',
    ],
    cues: [
      'Hips stay level',
      'Bar stays close',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/1f5aac5996dc4db7847cd11f2365a2a7/1f5aac5996dc4db7847cd11f2365a2a7.HD-1080p-2.5Mbps-102464504.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Overhead Seated Tricep Extensions': {
    steps: [
      'Sit tall with the bar overhead and the elbows narrow',
      'Lower the bar behind the head',
      'Extend until the arms are straight',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Elbows point forward, not out', 'Ribs down', 'Sit tall through the rep'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/8b1c3ccb1d47427a8128f1ef553bfb1a/8b1c3ccb1d47427a8128f1ef553bfb1a.HD-1080p-2.5Mbps-102464968.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Pendlay Row': {
    steps: [
      'Hinge with the bar on the floor and the back flat',
      'Row the bar to the ribs in one strong pull',
      'Return the bar to the floor and reset',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Reset every rep', 'Back flat, no rounding', 'Pull the elbows past the ribs'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/277b9ee6e9d14dcfa5f92b74d1094266/277b9ee6e9d14dcfa5f92b74d1094266.HD-1080p-2.5Mbps-102464591.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Pistol Squats': {
    steps: [
      'Stand on one leg on the plate with the other leg straight out in front',
      'Squat down under control to the bottom',
      'Stand without the free foot touching down',
    ],
    cues: [
      'Heel stays down',
      'Control the descent',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/b147cc1fef5445429e35c2fa117d819b/b147cc1fef5445429e35c2fa117d819b.HD-1080p-2.5Mbps-102464661.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Push-ups': {
    steps: [
      'Set the hands under the shoulders and the body in one line',
      'Lower the chest toward the floor with the elbows at about 45 degrees',
      'Press back to the top',
    ],
    cues: ['Ribs down, glutes on', 'Elbows at 45 degrees, not flared', 'Neck long'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/60b0c9abb94c436bb5d185b79f46082e/60b0c9abb94c436bb5d185b79f46082e.HD-1080p-2.5Mbps-102464765.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Rear Delt Flies': {
    steps: [
      'Hinge slightly with a handle in each hand and the arms long',
      'Pull the arms out wide to shoulder height',
      'Lower under control',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Lead with the pinkies', 'No shrug', 'Keep the torso still'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/07e719b644a142b4b95acef2c68ad480/07e719b644a142b4b95acef2c68ad480.HD-1080p-2.5Mbps-102464856.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Reverse Curls': {
    steps: [
      'Take the bar with the palms down and the elbows pinned',
      'Curl the bar to the chest',
      'Lower under control',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Wrists straight', 'Elbows pinned', 'No swing'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/da175a2c93c14abfac2b53372b48ac1f/da175a2c93c14abfac2b53372b48ac1f.HD-1080p-2.5Mbps-103751726.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  // also catalogued as: Romanian Deadlift (RDL)
  'Romanian Deadlift (RDL)': {
    steps: [
      'Stand on the plate with the bar in the hands and soft knees',
      'Hinge back, lowering the bar to mid-shin',
      'Stand by driving the hips forward',
    ],
    cues: [
      'Push the hips back',
      'Bar against the legs',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/617f1bfb2c7d428e9d13f9b383f7ccf2/617f1bfb2c7d428e9d13f9b383f7ccf2.HD-1080p-2.5Mbps-103101838.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Seated Shoulder Press': {
    steps: [
      'Sit tall with the bar at the shoulders',
      'Press overhead until the arms are straight',
      'Lower to the shoulders under control',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Ribs down, no arch', 'Press slightly back over the ears', 'Elbows under the wrists'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/5f2c525a1bf04f90bdcc264f71454286/5f2c525a1bf04f90bdcc264f71454286.HD-1080p-2.5Mbps-103751814.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  // also catalogued as: Shrugs
  Shrugs: {
    steps: [
      'Stand tall with the bar or the handles hanging at arm length',
      'Shrug the shoulders straight up and pause',
      'Lower under control',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Straight up, no roll', 'Pause at the top', 'Arms stay long'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/9053f97afa2244afa7a79b7d60b37afe/9053f97afa2244afa7a79b7d60b37afe.HD-1080p-2.5Mbps-104527714.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Somersault Squats': {
    steps: [
      'Set the bar low in front with the elbows forward and the hands under it',
      'Squat down, staying upright',
      'Stand by driving the floor away',
    ],
    cues: [
      'Elbows forward',
      'Chest tall',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/06f7ba9c5a5643b28fa5c2fb48d248c1/06f7ba9c5a5643b28fa5c2fb48d248c1.HD-1080p-2.5Mbps-102465137.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Split Squats': {
    steps: [
      'Take a split stance with the bar on the back',
      'Lower the back knee toward the floor',
      'Push through the front foot to stand',
    ],
    cues: [
      'Front shin vertical',
      'Hips square',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/caf83c90938f4898a3cd32f31cd8f858/caf83c90938f4898a3cd32f31cd8f858.HD-1080p-3.3Mbps-103108239.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Standing Band Adduction': {
    steps: [
      'Anchor the band at the ankle and stand side-on to the door anchor, holding the frame',
      'Sweep the working leg across the body',
      'Return under control',
    ],
    cues: ['Stand tall, no lean', 'Control the return', 'Keep the hips square'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/777f5ebb5f254fffa9980cdbcc2ae4ff/777f5ebb5f254fffa9980cdbcc2ae4ff.HD-1080p-2.5Mbps-102466726.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Standing Shoulder Press': {
    steps: [
      'Stand tall with the bar at the shoulders',
      'Press overhead until the arms are straight',
      'Lower to the shoulders',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Squeeze the glutes', 'Bar finishes over the ears', 'Ribs down'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/55f2ee9f4dc84c8cb6622a6510152255/55f2ee9f4dc84c8cb6622a6510152255.HD-1080p-2.5Mbps-103752032.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Suitcase Shrugs': {
    steps: [
      'Stand tall with one handle at the side',
      'Shrug that shoulder straight up and pause',
      'Lower under control',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['No lean to the side', 'Straight up', 'Arms stay long'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/3202c386a4ec4ff595fe0948234bb783/3202c386a4ec4ff595fe0948234bb783.HD-1080p-2.5Mbps-103752104.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Trap Deadlifts': {
    steps: [
      'Take a handle in each hand with the band under the plate',
      'Hinge and grip, chest up',
      'Stand tall and lower with a hinge',
    ],
    cues: [
      'Chest up',
      'Push the floor away',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/4b15bc3998d346f89632f7d619cc64e5/4b15bc3998d346f89632f7d619cc64e5.HD-1080p-2.5Mbps-104527764.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  // also catalogued as: Tricep Extensions, Tricep Extensions
  'Tricep Extensions': {
    steps: [
      'Bring the bar or the handles overhead with the elbows narrow',
      'Extend the forearms until the arms are straight',
      'Return until the forearms are beside the head',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Elbows narrow', 'Ribs down', 'Move only the forearms'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/d5f6ebed316c4ea3aefffdf23d1c25a5/d5f6ebed316c4ea3aefffdf23d1c25a5.HD-1080p-2.5Mbps-102466266.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Tricep Pushdowns': {
    steps: [
      'Stand at the door anchor with the elbows at the sides and the handles at chest height',
      'Press the handles down until the arms are straight',
      'Return to chest height under control',
    ],
    cues: ['Elbows stay in place', 'Squeeze at the bottom', 'No lean on the band'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/6e2c43ae927243a09d42d5054a419da3/6e2c43ae927243a09d42d5054a419da3.HD-1080p-2.5Mbps-102467040.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Upright Row': {
    steps: [
      'Stand with the bar at the thighs and the hands shoulder width',
      'Pull the bar up the body to the lower chest, elbows leading',
      'Lower under control',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Elbows lead, hands follow', 'Stop at the chest', 'No shrug'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/ec61025b3ec24988a92e0362ef28eaf7/ec61025b3ec24988a92e0362ef28eaf7.HD-1080p-2.5Mbps-103761092.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Wide Grip Curls': {
    steps: [
      'Take the bar with a wide, palms-up grip and the elbows pinned',
      'Curl to the chest',
      'Lower under control',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Elbows pinned', 'Full range', 'No swing'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/00d7e024782e45bbad2684b5d7717744/00d7e024782e45bbad2684b5d7717744.HD-1080p-2.5Mbps-102466157.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Yates Row': {
    steps: [
      'Hinge to about 30 degrees and take the bar with the palms up',
      'Row to the hips, elbows past the ribs',
      'Lower until the arms are long',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Pull to the belt', 'No torso heave', 'Back flat'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/ca233ce319d54e348563846b440b1b8b/ca233ce319d54e348563846b440b1b8b.HD-1080p-2.5Mbps-102465300.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Z Press': {
    steps: [
      'Sit on the floor with the legs out in front and the bar at the shoulders',
      'Press overhead until the arms are straight',
      'Lower to the shoulders',
      'Never step off the plate while bands are under tension',
    ],
    cues: ['Sit tall, no lean back', 'Ribs down', 'Bar finishes over the ears'],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/c1e45d874d18445ea26f3a61f50f3d1c/c1e45d874d18445ea26f3a61f50f3d1c.HD-1080p-2.5Mbps-102465337.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
  'Zercher Squat': {
    steps: [
      'Set the bar in the crooks of the elbows with the elbows high',
      'Brace and squat to the thighs level',
      'Stand by driving the floor away',
    ],
    cues: [
      'Elbows up',
      'Brace before descending',
      'Never step off the plate while bands are under tension',
    ],
    demoUrl:
      'https://cdn.shopify.com/videos/c/vp/d4cb36937b304939809b32b447df72df/d4cb36937b304939809b32b447df72df.HD-1080p-2.5Mbps-102465372.mp4',
    demoSource: 'harambe_site',
    demoMedia: 'linked',
  },
};

export function guideInstructionsMd(guide: ExerciseGuideSeed): string {
  return guide.steps.map((step, index) => `${index + 1}. ${step}`).join('\n');
}

export function guideCuesMd(guide: ExerciseGuideSeed): string {
  return guide.cues.map((cue) => `- ${cue}`).join('\n');
}

export const GUIDE_SOURCE = 'harambe_catalogue';

interface GuideRow {
  id: number;
  name: string;
  instructions_md: string | null;
  cues_md: string | null;
  demo_url: string | null;
  demo_source: string | null;
  demo_media: string | null;
  source: string | null;
  source_url: string | null;
}

/**
 * Fill the 51 guide rows, by name. Idempotent: a row already carrying the
 * authored values is left alone and not counted. Throws when a guide has no
 * library row — a half-applied library must fail loudly rather than leave a
 * movement Coach answers without a how-to.
 *
 * Called once at boot (src/index.ts) right after the migrations.
 */
export function applyExerciseGuides(db: Db): number {
  const rows = db.$client
    .prepare(
      `SELECT id, name, instructions_md, cues_md, demo_url, demo_source, demo_media, source, source_url
         FROM exercises`,
    )
    .all() as GuideRow[];
  const byName = new Map(rows.map((row) => [row.name.toLowerCase(), row]));
  const missing = Object.keys(EXERCISE_GUIDES).filter((name) => !byName.has(name.toLowerCase()));
  if (missing.length > 0) {
    throw new Error(
      `exercise guides have no library row: ${missing.join(', ')} — run the migrations that seed the library first`,
    );
  }

  const update = db.$client.prepare(
    `UPDATE exercises
        SET instructions_md = ?, cues_md = ?, demo_url = ?, demo_source = ?, demo_media = ?,
            source = ?, source_url = ?, updated_at = ?
      WHERE id = ?`,
  );
  let written = 0;
  db.$client.transaction(() => {
    const now = Date.now();
    for (const [name, guide] of Object.entries(EXERCISE_GUIDES)) {
      const row = byName.get(name.toLowerCase());
      if (row === undefined) continue;
      const instructionsMd = guideInstructionsMd(guide);
      const cuesMd = guideCuesMd(guide);
      const unchanged =
        row.instructions_md === instructionsMd &&
        row.cues_md === cuesMd &&
        row.demo_url === guide.demoUrl &&
        row.demo_source === guide.demoSource &&
        row.demo_media === guide.demoMedia &&
        row.source === GUIDE_SOURCE &&
        row.source_url === null;
      if (unchanged) continue;
      update.run(
        instructionsMd,
        cuesMd,
        guide.demoUrl,
        guide.demoSource,
        guide.demoMedia,
        GUIDE_SOURCE,
        null,
        now,
        row.id,
      );
      written += 1;
    }
  })();
  return written;
}
