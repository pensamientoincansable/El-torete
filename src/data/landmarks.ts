/** Lugares emblemáticos pendientes de modelado; coordenadas aproximadas en el plano jugable. */
export interface LandmarkDefinition {
  id: string;
  name: string;
  x: number;
  z: number;
  note: string;
}

export const MADRID_LANDMARKS: readonly LandmarkDefinition[] = [
  { id: 'sol', name: 'Puerta del Sol', x: 9, z: 9, note: 'Aquí pondremos la Puerta del Sol.' },
  {
    id: 'plaza-mayor',
    name: 'Plaza Mayor',
    x: -18,
    z: -18,
    note: 'Aquí pondremos la Plaza Mayor.',
  },
  {
    id: 'cibeles',
    name: 'Fuente de Cibeles',
    x: 18,
    z: 18,
    note: 'Aquí pondremos la fuente de Cibeles.',
  },
  {
    id: 'quijote',
    name: 'Monumento a Cervantes',
    x: 36,
    z: -18,
    note: 'Aquí pondremos el monumento a Cervantes y las estatuas de Don Quijote y Sancho Panza.',
  },
  {
    id: 'palacio-real',
    name: 'Palacio Real',
    x: -36,
    z: 18,
    note: 'Aquí pondremos el Palacio Real.',
  },
  {
    id: 'atocha',
    name: 'Estación de Atocha',
    x: 18,
    z: 54,
    note: 'Aquí pondremos la estación histórica de Atocha.',
  },
];
