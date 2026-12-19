import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

await MeshoptDecoder.ready;

/**
 * Comprueba los GLB del personaje tal como llegan al juego.
 *
 * No usa three ni el navegador: lee el contenedor GLB a mano y valida lo que de verdad importa y
 * no se ve a simple vista:
 *
 *  - que el archivo sea un GLB válido (cabecera, bloque JSON, bloque BIN y longitudes),
 *  - que el GLB comprimido del protagonista conserve los 63 894 triángulos, 36 442 vértices,
 *    tres texturas, 34 huesos Mixamo y cinco clips del modelo riggeado, sin simplificar,
 *  - que la malla del reparto tenga **una sola primitiva** con el atributo `aregion`, con solo
 *    los valores 0, 1 y 2 y con las tres regiones no vacías (si una región se quedara sin
 *    triángulos, esa parte del personaje no se teñiría),
 *  - que el esqueleto del reparto esté completo (65 huesos, matrices inversas de piel que
 *    apunten a datos reales), porque sin ellas el personaje se desarma,
 *  - que los nombres de hueso sean los limpios que usan los clips (`Hips`, no `mixamorig:Hips`),
 *  - que estén las seis piezas de la multitud y que cada pivote caiga dentro de su pieza.
 *
 * Es el archivo que habría cazado los dos fallos del horneado: el esqueleto sin `Armature` (el
 * personaje salía a 400 m) y los huesos con prefijo (las animaciones no enganchaban ni una pista).
 */

const root = process.cwd();
const optimized = join(root, 'src/assets/personajes/optimized');

function readGlb(path) {
  const data = readFileSync(path);
  assert.equal(data.readUInt32LE(0), 0x46546c67, `${path}: no es un GLB (falta la cabecera)`);
  assert.equal(data.readUInt32LE(4), 2, `${path}: versión de GLB distinta de 2`);
  assert.equal(data.readUInt32LE(8), data.length, `${path}: la longitud de cabecera no cuadra`);
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset < data.length) {
    const length = data.readUInt32LE(offset);
    const type = data.readUInt32LE(offset + 4);
    assert.ok(offset + 8 + length <= data.length, `${path}: bloque fuera del archivo`);
    if (type === 0x4e4f534a)
      json = JSON.parse(data.subarray(offset + 8, offset + 8 + length).toString('utf8'));
    if (type === 0x004e4942) bin = data.subarray(offset + 8, offset + 8 + length);
    offset += 8 + length;
  }
  assert.ok(json, `${path}: no tiene bloque JSON`);
  // El GLB comprimido con Meshopt guarda los datos comprimidos en el bloque BIN (buffer 0) y
  // declara un segundo buffer lógico con los datos decodificados. Se reconstruye aquí para poder
  // leer accessors y matrices de piel exactamente igual que en el navegador.
  return { json, bin, buffers: [bin], size: data.length };
}

function decodeMeshoptBuffers(glb) {
  const { json, buffers } = glb;
  const fallbackIndex = json.buffers.findIndex(
    (buffer) => buffer.extensions?.EXT_meshopt_compression?.fallback === true,
  );
  if (fallbackIndex < 0) return;
  const fallback = new Uint8Array(json.buffers[fallbackIndex].byteLength);
  for (const view of json.bufferViews) {
    const ext = view.extensions?.EXT_meshopt_compression;
    if (!ext) continue;
    const compressed = buffers[ext.buffer];
    const source = new Uint8Array(
      compressed.buffer,
      compressed.byteOffset + (ext.byteOffset ?? 0),
      ext.byteLength,
    );
    const target = new Uint8Array(fallback.buffer, view.byteOffset ?? 0, view.byteLength);
    MeshoptDecoder.decodeGltfBuffer(
      target,
      ext.count,
      ext.byteStride,
      source,
      ext.mode,
      ext.filter,
    );
  }
  buffers[fallbackIndex] = fallback;
}

const TYPES = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
function accessor(glb, index) {
  const entry = glb.json.accessors[index];
  assert.ok(entry, `accessor ${index} inexistente`);
  const view = glb.json.bufferViews[entry.bufferView];
  assert.ok(view, `bufferView ${entry.bufferView} inexistente`);
  const buffer = glb.buffers?.[view.buffer] ?? glb.bin;
  assert.ok(buffer, `buffer ${view.buffer} inexistente`);
  const Type = TYPES[entry.componentType];
  const components = COMPONENTS[entry.type];
  const elementBytes = components * BYTES[entry.componentType];
  const stride = view.byteStride ?? elementBytes;
  const start = (view.byteOffset ?? 0) + (entry.byteOffset ?? 0);
  assert.ok(
    start + (entry.count - 1) * stride + elementBytes <= buffer.length,
    `accessor ${index} se sale del binario`,
  );
  // Algunos GLB intercalan atributos en un bufferView con `byteStride`: cada elemento hay que
  // copiarlo por separado. Los demás usan accessors contiguos.
  if (stride === elementBytes) {
    return new Type(buffer.buffer, buffer.byteOffset + start, entry.count * components);
  }
  const values = new Type(entry.count * components);
  for (let item = 0; item < entry.count; item += 1) {
    const offset = buffer.byteOffset + start + item * stride;
    values.set(new Type(buffer.buffer, offset, components), item * components);
  }
  return values;
}

// --- el protagonista: aventurero riggeado --------------------------------------------------------
{
  const glb = readGlb(join(optimized, 'aventurero.glb'));
  decodeMeshoptBuffers(glb);
  const { json } = glb;
  const required = json.extensionsRequired ?? [];
  assert.ok(
    required.includes('KHR_mesh_quantization') && required.includes('EXT_meshopt_compression'),
    'el aventurero debe comprimirse con Meshopt y cuantizar atributos',
  );
  assert.equal(json.buffers.length, 2, 'Meshopt necesita un buffer comprimido y otro de reserva');
  assert.equal(
    json.buffers[1].extensions?.EXT_meshopt_compression?.fallback,
    true,
    'falta el buffer de reserva de EXT_meshopt_compression',
  );
  assert.equal(json.meshes.length, 1, 'el aventurero debe ser una sola malla');
  assert.equal(json.meshes[0].primitives.length, 1, 'el aventurero debe tener una primitiva');
  assert.equal(json.materials.length, 1, 'el aventurero debe tener un solo material');
  assert.equal(json.textures.length, 3, 'faltan las texturas del aventurero');
  assert.equal(json.images.length, 3, 'faltan las imágenes incrustadas del aventurero');
  assert.deepEqual(
    json.images.map((image) => image.mimeType),
    ['image/jpeg', 'image/jpeg', 'image/png'],
    'se han convertido o reordenado las texturas originales',
  );
  assert.equal(json.materials[0].doubleSided, true, 'la malla original es de doble cara');
  const pbr = json.materials[0].pbrMetallicRoughness;
  assert.ok(pbr.baseColorTexture, 'falta el atlas de color');
  assert.ok(pbr.metallicRoughnessTexture, 'falta el mapa metallic/roughness');
  assert.ok(json.materials[0].normalTexture, 'falta el mapa de normales');

  const primitive = json.meshes[0].primitives[0];
  const attributes = primitive.attributes;
  for (const name of ['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0']) {
    assert.ok(attributes[name] !== undefined, `falta el atributo ${name} del aventurero`);
  }
  assert.equal(attributes.COLOR_0, undefined, 'COLOR_0 no pertenece al modelo riggeado');
  assert.equal(json.accessors[attributes.POSITION].componentType, 5122, 'POSITION debe ser i16');
  assert.equal(json.accessors[attributes.POSITION].normalized, true, 'POSITION debe ir normalizada');
  assert.equal(json.accessors[attributes.NORMAL].componentType, 5120, 'NORMAL debe ser i8');
  assert.equal(json.accessors[attributes.TEXCOORD_0].componentType, 5123, 'UV debe ser u16');
  assert.equal(json.accessors[attributes.JOINTS_0].componentType, 5121, 'JOINTS_0 debe ser u8');
  assert.equal(json.accessors[attributes.WEIGHTS_0].normalized, true, 'WEIGHTS_0 normalizado');

  const indices = accessor(glb, primitive.indices);
  const triangles = indices.length / 3;
  const vertices = json.accessors[attributes.POSITION].count;
  assert.equal(triangles, 63894, 'se han perdido triángulos: la malla debe estar completa');
  assert.equal(vertices, 36442, 'se han perdido vértices: la malla debe estar completa');
  assert.ok(glb.size < 8 * 1024 * 1024, `el GLB pesa ${glb.size} bytes, demasiado para Pages`);

  assert.equal(json.skins.length, 1, 'el aventurero debe tener un esqueleto');
  const skin = json.skins[0];
  assert.equal(skin.joints.length, 34, 'el rig debe conservar sus 34 huesos');
  const boneNames = skin.joints.map((joint) => json.nodes[joint].name);
  for (const name of ['Hips', 'Spine', 'Head', 'LeftArm', 'RightArm', 'LeftUpLeg', 'RightUpLeg']) {
    assert.ok(boneNames.includes(name), `falta el hueso ${name}`);
  }
  assert.equal(json.nodes[skin.skeleton].name, 'Hips', 'la raíz del esqueleto debe ser Hips');
  const inverseBind = accessor(glb, skin.inverseBindMatrices);
  assert.equal(inverseBind.length / 16, 34, 'faltan matrices inversas de piel');
  assert.ok(
    [...inverseBind].every((value) => Number.isFinite(value)),
    'matriz inversa de piel con valores no finitos',
  );
  assert.equal(json.animations.length, 5, 'faltan clips del GLB riggeado');
  const clipNames = json.animations.map((animation) => animation.name);
  for (const name of ['idle', 'walk', 'run', 'jump', 'talk']) {
    assert.ok(clipNames.includes(name), `falta el clip ${name}`);
  }
  for (const animation of json.animations) {
    assert.equal(animation.channels.length, 35, `${animation.name} debe animar los 34 huesos y Hips.position`);
    for (const channel of animation.channels) {
      assert.ok(
        boneNames.includes(json.nodes[channel.target.node].name),
        `${animation.name} apunta a un nodo que no es hueso`,
      );
    }
  }

  const stats = JSON.parse(readFileSync(join(optimized, 'aventurero-stats.json'), 'utf8'));
  assert.equal(stats.bytes, glb.size, 'las estadísticas no cuadran con el tamaño del GLB');
  assert.equal(stats.triangles, triangles, 'las estadísticas no cuadran con los triángulos');
  assert.equal(stats.sourceTriangles, 63894, 'falta la cifra de triángulos del original');
  assert.equal(stats.sourceVertices, 191682, 'falta la cifra de vértices del original');
  assert.equal(stats.vertices, vertices, 'vértices incorrectos');
  assert.equal(stats.bones, 34, 'el rig debe tener 34 huesos');
  assert.equal(stats.clips.length, 5, 'faltan clips en las estadísticas');
  assert.equal(stats.textures, 3, 'faltan texturas en las estadísticas');
  assert.equal(stats.images, 3, 'faltan imágenes en las estadísticas');
  assert.equal(stats.simplify, false, 'el aventurero no debe simplificarse');
  assert.ok(Math.abs(stats.height - 1.9) < 0.001, 'la altura del modelo cambió');
  assert.ok(Math.abs(stats.groundOffset) < 0.001, 'el modelo debe apoyarse en y=0');
  assert.ok(Math.abs(stats.hipHeight - 1.061329) < 0.001, 'la cadera cambió de altura');
  assert.equal(
    stats.source,
    'el lucas/El lucas_animated_mixamo_60fps_All_animation.fbx',
    'source incorrecto',
  );
  assert.ok(stats.extensions.includes('KHR_mesh_quantization'), 'falta la extensión de cuantización');
  assert.ok(stats.extensions.includes('EXT_meshopt_compression'), 'falta la extensión de Meshopt');
  console.log(
    `Aventurero riggeado: ${triangles} triángulos, 34 huesos, 5 clips y 3 texturas, ` +
      `${(glb.size / 1024 / 1024).toFixed(2)} MB con Meshopt.`,
  );
}

// --- el reparto ------------------------------------------------------------------------------
{
  const glb = readGlb(join(optimized, 'character.glb'));
  const { json } = glb;
  assert.equal(json.meshes.length, 1, 'el personaje debe ser una sola malla');
  const primitives = json.meshes[0].primitives;
  // Una primitiva y un material: un draw call por personaje. Antes eran tres (uno por región).
  assert.equal(
    primitives.length,
    1,
    `el personaje debe tener 1 primitiva, tiene ${primitives.length}`,
  );
  assert.equal(json.materials.length, 1, 'el personaje debe compartir un solo material');
  const attributes = primitives[0].attributes;
  assert.ok(attributes.aregion !== undefined, 'falta el atributo aregion');
  assert.ok(attributes.POSITION !== undefined, 'falta POSITION');
  assert.ok(
    attributes.JOINTS_0 !== undefined && attributes.WEIGHTS_0 !== undefined,
    'falta la piel',
  );

  // El atributo de región: solo 0, 1 y 2, y las tres con triángulos.
  const region = accessor(glb, attributes.aregion);
  const values = new Set(region);
  assert.deepEqual([...values].sort(), [0, 1, 2], `aregion debe ser 0, 1 y 2 (es ${[...values]})`);
  const indices = accessor(glb, primitives[0].indices);
  const perRegion = [0, 0, 0];
  // Un triángulo es de la región de su primer vértice, que es como se reparte en el horneado.
  for (let i = 0; i < indices.length; i += 3) perRegion[region[indices[i]]] += 1;
  for (const [index, name] of ['head', 'torso', 'legs'].entries()) {
    assert.ok(
      perRegion[index] > 1000,
      `la región ${name} tiene ${perRegion[index]} triángulos, muy pocos`,
    );
  }
  const triangles = indices.length / 3;
  assert.ok(triangles < 96047, `la malla debe estar reducida (${triangles} triángulos)`);
  assert.ok(triangles > 80000, `la malla no debe perder detalle (${triangles} triángulos)`);

  // El esqueleto: completo y con matrices inversas de piel de verdad.
  assert.equal(json.skins.length, 1, 'el personaje debe tener un esqueleto');
  assert.equal(
    json.skins[0].joints.length,
    65,
    `deben ser 65 huesos, son ${json.skins[0].joints.length}`,
  );
  assert.ok(Number.isInteger(json.skins[0].inverseBindMatrices), 'falta inverseBindMatrices');
  const inverseBind = accessor(glb, json.skins[0].inverseBindMatrices);
  assert.equal(inverseBind.length / 16, 65, 'deben ser 65 matrices inversas de piel');
  // Una matriz inversa de piel en la que todo es cero o NaN no sirve: el vértice se va al infinito.
  let usable = 0;
  for (let i = 0; i < inverseBind.length; i += 16) {
    const matrix = [...inverseBind.slice(i, i + 16)];
    assert.ok(
      matrix.every((value) => Number.isFinite(value)),
      `matriz inversa ${i / 16} con valores no finitos`,
    );
    if (matrix.some((value) => Math.abs(value) > 1e-6)) usable += 1;
  }
  assert.equal(usable, 65, `solo ${usable} matrices inversas de piel son utilizables`);

  // Nombres de hueso limpios: los clips usan `Hips`, no `mixamorig:Hips`.
  const boneNames = json.skins[0].joints.map((joint) => json.nodes[joint].name);
  assert.ok(
    boneNames.every((name) => !/^mixamorig/i.test(name)),
    'algún hueso conserva el prefijo mixamorig',
  );
  for (const required of ['Hips', 'Spine', 'Head', 'LeftArm', 'RightLeg']) {
    assert.ok(boneNames.includes(required), `falta el hueso ${required}`);
  }
  // La cadera cuelga del `Armature`, que es lo que lleva la escala a metros.
  const armature = json.nodes.find((node) => node.name === 'Armature');
  assert.ok(armature, 'falta el nodo Armature (la escala y la rotación del esqueleto)');
  assert.ok(
    armature.children.includes(json.skins[0].joints[0]),
    'la cadera debe colgar del Armature',
  );
  // La nariz apunta a **+z**: es la orientación que asume el juego (`atan2(dirX, dirZ)`). Si el
  // modelo cambiara de sentido, el jugador andaría de espaldas y no se vería en ninguna prueba
  // numérica de geometría. Se busca el vértice más adelantado en z de la zona de la cara.
  const positions = accessor(glb, attributes.POSITION);
  let noseZ = -Infinity;
  let faceMinY = Infinity;
  let faceMaxY = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (Math.abs(x) > 0.1 || y < 1.5 || y > 1.85) continue;
    faceMinY = Math.min(faceMinY, y);
    faceMaxY = Math.max(faceMaxY, y);
    noseZ = Math.max(noseZ, z);
  }
  assert.ok(noseZ > 0.2, `la cara del personaje debe mirar a +z (nariz en z=${noseZ.toFixed(2)})`);
  assert.ok(faceMinY > 1.4 && faceMaxY < 1.9, 'la cabeza debe estar entre 1,4 y 1,9 m');
  console.log(
    `Personaje: ${triangles} triángulos, regiones ${perRegion.map((n) => n.toFixed(0)).join('/')}, ` +
      `${boneNames.length} huesos, nariz en z=${noseZ.toFixed(2)}, ${(glb.size / 1024 / 1024).toFixed(2)} MB.`,
  );
}

// --- las animaciones -------------------------------------------------------------------------
{
  const glb = readGlb(join(optimized, 'animations.glb'));
  const names = glb.json.animations.map((animation) => animation.name);
  for (const required of ['idle', 'walk', 'run', 'jump', 'sit', 'talk']) {
    assert.ok(names.includes(required), `falta el clip ${required}`);
  }
  const nodes = glb.json.nodes.map((node) => node.name);
  for (const animation of glb.json.animations) {
    assert.ok(animation.channels.length > 20, `el clip ${animation.name} tiene muy pocos canales`);
    for (const channel of animation.channels) {
      assert.ok(
        nodes[channel.target.node],
        `el clip ${animation.name} apunta a un nodo inexistente`,
      );
      // Los canales no pueden apuntar a nodos con prefijo: el personaje los tiene limpios.
      assert.ok(
        !/^mixamorig/i.test(nodes[channel.target.node]),
        `canal de ${animation.name} con prefijo`,
      );
    }
  }
  // El hueso raíz no lleva traslación: en los FBX de origen viene en centímetros y aplicarla
  // desarma el personaje (es el fallo que se corrigió). Los giros sí.
  const rootNode = nodes.indexOf('Hips');
  for (const animation of glb.json.animations) {
    const translation = animation.channels.find(
      (channel) => channel.target.node === rootNode && channel.target.path === 'translation',
    );
    assert.equal(translation, undefined, `el clip ${animation.name} mueve la cadera (traslación)`);
  }
  console.log(`Animaciones: ${names.length} clips (${names.join(', ')}).`);
}

// --- las piezas de la multitud ---------------------------------------------------------------
{
  const stats = JSON.parse(readFileSync(join(optimized, 'crowd-stats.json'), 'utf8'));
  const pieces = ['head', 'torso', 'armLeft', 'armRight', 'legLeft', 'legRight'];
  let triangles = 0;
  for (const piece of pieces) {
    const glb = readGlb(join(optimized, `crowd-${piece}.glb`));
    assert.equal(
      glb.json.skins,
      undefined,
      `la pieza ${piece} no debe llevar esqueleto (es rígida)`,
    );
    assert.equal(glb.json.meshes.length, 1, `la pieza ${piece} debe ser una malla`);
    assert.equal(
      glb.json.meshes[0].primitives.length,
      1,
      `la pieza ${piece} debe ser una primitiva`,
    );
    const primitive = glb.json.meshes[0].primitives[0];
    assert.equal(glb.json.meshes[0].name, piece, `la pieza ${piece} debe llamarse como el archivo`);
    const positions = accessor(glb, primitive.attributes.POSITION);
    const count = positions.length / 3;
    triangles += accessor(glb, primitive.indices).length / 3;
    assert.ok(count > 100, `la pieza ${piece} no tiene vértices`);

    // El pivote (la articulación) tiene que caer dentro de la caja de la pieza: si se sale, el
    // giro la manda a volar y el peatón se descompone al andar.
    const [px, py, pz] = stats.pieces[piece].pivot;
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity,
      maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      minX = Math.min(minX, positions[i]);
      maxX = Math.max(maxX, positions[i]);
      minY = Math.min(minY, positions[i + 1]);
      maxY = Math.max(maxY, positions[i + 1]);
      minZ = Math.min(minZ, positions[i + 2]);
      maxZ = Math.max(maxZ, positions[i + 2]);
    }
    const margin = 0.04;
    assert.ok(
      px >= minX - margin &&
        px <= maxX + margin &&
        py >= minY - margin &&
        py <= maxY + margin &&
        pz >= minZ - margin &&
        pz <= maxZ + margin,
      `el pivote de ${piece} (${px}, ${py}, ${pz}) se sale de su caja`,
    );
    // Cada pieza ocupa su tramo de altura: la cabeza arriba, las piernas abajo.
    if (piece === 'head')
      assert.ok(minY > 1.3, `la cabeza empieza demasiado abajo (${minY.toFixed(2)})`);
    if (piece.startsWith('leg'))
      assert.ok(minY < 0.05, `la pierna no llega al suelo (${minY.toFixed(2)})`);
    if (piece.startsWith('arm'))
      assert.ok(Math.abs(px) > 0.12, `el brazo ${piece} no está a un lado`);
  }
  // Las seis piezas juntas pesan menos que el jugador: son la versión a 10–60 m.
  assert.ok(triangles < 88793, `las piezas suman ${triangles} triángulos, más que el jugador`);
  assert.equal(Object.keys(stats.pieces).length, 6, 'deben ser seis piezas');

  // Topología cerrada: al soldar por posición las seis piezas deben formar una malla hermética
  // (el antiguo vertex-clustering dejaba miles de agujeros y se veían semi-transparentes).
  const edgeCounts = new Map();
  let lowestFootY = Infinity;
  for (const piece of ['head', 'torso', 'armLeft', 'armRight', 'legLeft', 'legRight']) {
    const pieceGltf = readGlb(join(optimized, `crowd-${piece}.glb`));
    const prim = pieceGltf.json.meshes[0].primitives[0];
    const pos = accessor(pieceGltf, prim.attributes.POSITION);
    const idx = accessor(pieceGltf, prim.indices);
    if (piece.startsWith('leg')) {
      for (let i = 1; i < pos.length; i += 3) lowestFootY = Math.min(lowestFootY, pos[i]);
    }
    const keyOf = (v) =>
      `${Math.round(pos[v * 3] * 2000)},${Math.round(pos[v * 3 + 1] * 2000)},${Math.round(pos[v * 3 + 2] * 2000)}`;
    for (let i = 0; i < idx.length; i += 3) {
      const tri = [keyOf(idx[i]), keyOf(idx[i + 1]), keyOf(idx[i + 2])];
      for (let k = 0; k < 3; k += 1) {
        const a = tri[k];
        const b = tri[(k + 1) % 3];
        if (a === b) continue;
        const edge = a < b ? `${a}|${b}` : `${b}|${a}`;
        edgeCounts.set(edge, (edgeCounts.get(edge) ?? 0) + 1);
      }
    }
  }
  let openEdges = 0;
  for (const count of edgeCounts.values()) if (count === 1) openEdges += 1;
  assert.ok(
    openEdges < 200,
    `la malla de multitud tiene demasiadas aristas abiertas (${openEdges}): volvería a verse con huecos`,
  );
  assert.ok(lowestFootY < 0.01, `los pies de multitud deben apoyar en y=0 (minY=${lowestFootY.toFixed(4)})`);
  console.log(`Multitud: 6 piezas, ${triangles.toFixed(0)} triángulos en total, ${openEdges} aristas abiertas.`);
}

console.log('Personajes: aventurero, reparto, animaciones y piezas de multitud correctos.');
