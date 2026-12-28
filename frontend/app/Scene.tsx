"use client";
/* eslint-disable react-hooks/immutability -- three.js nesneleri yerinde değiştirilir */

import { RoundedBox } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { memo, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Olay, Sinif } from "./useSystem";

export type ParkProps = {
  bagli: boolean;
  /** Kameranın önündeki şey: null = boş, "?" = henüz karar yok */
  cop: string | null;
  kapak: Sinif | null;
  cam: number | null;
  plastik: number | null;
  sinir: number;
  olay: Olay | null;
};

const MURDUM = "#3a1363";
const SARI = "#ffcc12";
const KIRMIZI = "#ff3126";
const MERCAN = "#ff6b4a";
const YESIL = "#0fb877";
const GRI = "#b9c6d2";

const KUTU_BOY = 1.7;
const KUTU_UST = 0.8; // üst yarıçap
const KUTU_ALT = 0.62;
const SISE_SAYISI = 60; // kutu tam doluyken içindeki şişe
const sakin = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const yaklas = (a: number, b: number, hiz: number, dt: number) => (sakin() ? b : THREE.MathUtils.damp(a, b, hiz, dt));

/** Parlak plastik için küçük bir yansıma ortamı; dışarıdan dosya indirmez. */
function Yansima() {
  const { gl, scene } = useThree();
  useEffect(() => {
    const uretici = new THREE.PMREMGenerator(gl);
    const hedef = uretici.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = hedef.texture;
    scene.environmentIntensity = 0.35;
    return () => {
      scene.environment = null;
      hedef.dispose();
      uretici.dispose();
    };
  }, [gl, scene]);
  return null;
}

/** Geniş ekranda kutular televizyonun iki yanında, dar ekranda altında durur. */
function useDuzen() {
  useThree((s) => s.size.width); // pencere boyutu değişince yenilensin
  return window.innerWidth > 1000
    ? { x: 3.75, olcek: 1.45, kaide: 1, ayak: 0.8, tepe: 4.6, en: 10.8, boy: 6.7, bakis: 2.5, uzak: 10.4 }
    : { x: 1.45, olcek: 1.15, kaide: 0.5, ayak: 3.5, tepe: 5.4, en: 5.6, boy: 11.6, bakis: 4.55, uzak: 12.5 };
}
const yonu = (sinif: Sinif) => (sinif === "Cam" ? -1 : 1);

/** Sahneyi ekrana sığdırır ve televizyonun oturacağı yeri CSS'e bildirir. */
function Kadraj() {
  const { camera, size, gl } = useThree();
  const { ayak, en, boy, bakis, uzak } = useDuzen();
  useEffect(() => {
    const mercek = camera as THREE.PerspectiveCamera;
    const birim = Math.min(size.width / en, size.height / boy); // 1 birimin piksel karşılığı
    mercek.fov = THREE.MathUtils.radToDeg(2 * Math.atan(size.height / (2 * birim * uzak)));
    mercek.position.set(0, 4.1, uzak);
    mercek.lookAt(0, bakis, 0);
    mercek.updateProjectionMatrix();
    mercek.updateMatrixWorld();
    const y = new THREE.Vector3(0, ayak, 0).project(mercek).y;
    const kok = gl.domElement.closest("main");
    kok?.style.setProperty("--ayak", `${((1 - y) / 2) * size.height}px`);
    kok?.style.setProperty("--birim", `${birim}px`);
  }, [camera, size, gl, ayak, en, boy, bakis, uzak]);
  return null;
}

const nokta = (liste: number[][]) => liste.map(([r, y]) => new THREE.Vector2(r, y));
/** Boyu 1 birim şişeler: camın omzu yuvarlak, plastiğin gövdesi boğumlu. */
const SEKIL: Record<Sinif, THREE.LatheGeometry> = {
  Cam: new THREE.LatheGeometry(
    nokta([[0, -0.5], [0.15, -0.5], [0.175, -0.47], [0.175, 0.02], [0.16, 0.1], [0.1, 0.2], [0.062, 0.3], [0.058, 0.44], [0.08, 0.45], [0.08, 0.5], [0, 0.5]]), 28),
  Plastik: new THREE.LatheGeometry(
    nokta([[0, -0.5], [0.16, -0.5], [0.19, -0.45], [0.19, -0.3], [0.165, -0.26], [0.19, -0.21], [0.165, -0.15], [0.19, -0.09], [0.165, -0.03], [0.19, 0.03], [0.19, 0.16], [0.13, 0.3], [0.065, 0.37], [0.065, 0.42], [0, 0.42]]), 28),
};
const KAPAK_SEKLI = new THREE.CylinderGeometry(0.085, 0.085, 0.11, 20);
const RENKLER: Record<Sinif, string[]> = {
  Cam: ["#0fa958", "#8a4b12", "#0fa958", "#2ec4e6", "#0c7a42", "#d98a1f"],
  Plastik: ["#4db8ff", "#ffffff", "#ff8fbf", "#4db8ff", "#ffe065", "#ff6a3d"],
};

/** Kutunun içindeki şişeler; sayısı ve yüksekliği sensörün ölçtüğü doluluktan gelir. */
function Icindekiler({ sinif, doluluk }: { sinif: Sinif; doluluk: number }) {
  const govde = useRef<THREE.InstancedMesh>(null);
  const kapaklar = useRef<THREE.InstancedMesh>(null);
  const gosterilen = useRef(0);
  const yerler = useMemo(() => Array.from({ length: SISE_SAYISI }, (_, i) => {
    const kat = i / SISE_SAYISI;
    const y = 0.16 + kat * (KUTU_BOY - 0.2);
    const r = (i % 5 === 0 ? 0.12 : 0.62) * (KUTU_ALT + (KUTU_UST - KUTU_ALT) * kat - 0.12);
    const aci = i * 2.4;
    const matris = new THREE.Matrix4().compose(
      new THREE.Vector3(Math.cos(aci) * r, y, Math.sin(aci) * r),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(1.2 + Math.sin(i * 5.1) * 0.5, i * 1.7, Math.cos(i * 3.3) * 0.7)),
      new THREE.Vector3(0.62, 0.62, 0.62),
    );
    return { matris, kapak: matris.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.46, 0)) };
  }), []);

  useEffect(() => {
    const renk = new THREE.Color();
    yerler.forEach(({ matris, kapak }, i) => {
      govde.current!.setMatrixAt(i, matris);
      govde.current!.setColorAt(i, renk.set(RENKLER[sinif][i % 6]));
      kapaklar.current?.setMatrixAt(i, kapak);
      kapaklar.current?.setColorAt(i, renk.set([KIRMIZI, "#1467e0", "#ffffff"][i % 3]));
    });
    for (const m of [govde.current, kapaklar.current]) {
      if (!m) continue;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }, [yerler, sinif]);

  useFrame((_, dt) => {
    gosterilen.current = yaklas(gosterilen.current, (doluluk / 100) * SISE_SAYISI, 2.5, dt);
    const n = Math.round(gosterilen.current);
    govde.current!.count = n;
    if (kapaklar.current) kapaklar.current.count = n;
  });

  return (
    <group>
      <instancedMesh ref={govde} args={[SEKIL[sinif], undefined, SISE_SAYISI]} frustumCulled={false}>
        <meshPhysicalMaterial roughness={sinif === "Cam" ? 0.08 : 0.3} clearcoat={1} />
      </instancedMesh>
      {sinif === "Plastik" && (
        <instancedMesh ref={kapaklar} args={[KAPAK_SEKLI, undefined, SISE_SAYISI]} frustumCulled={false}>
          <meshPhysicalMaterial roughness={0.3} clearcoat={0.6} />
        </instancedMesh>
      )}
    </group>
  );
}

/** Birbirini kovalayan üç oktan oluşan geri dönüşüm amblemi. */
function amblemCiz(kalem: CanvasRenderingContext2D, x: number, y: number, r: number, renk: string) {
  const kose = (i: number) => [Math.cos(-Math.PI / 2 + (i * 2 * Math.PI) / 3) * r, Math.sin(-Math.PI / 2 + (i * 2 * Math.PI) / 3) * r];
  const ara = (a: number[], b: number[], t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  kalem.save();
  kalem.translate(x, y);
  kalem.fillStyle = kalem.strokeStyle = renk;
  kalem.lineWidth = r * 0.36;
  for (let i = 0; i < 3; i++) {
    const [once, k, sonra] = [kose(i + 2), kose(i), kose(i + 1)];
    const bas = ara(once, k, 0.66);
    const g1 = ara(once, k, 0.86);
    const g2 = ara(once, k, 1).map((v, n) => v + (sonra[n] - k[n]) * 0.14);
    const son = ara(k, sonra, 0.34);
    kalem.beginPath();
    kalem.moveTo(bas[0], bas[1]);
    kalem.lineTo(g1[0], g1[1]);
    kalem.quadraticCurveTo(k[0], k[1], g2[0], g2[1]);
    kalem.lineTo(son[0], son[1]);
    kalem.stroke();
    // Ok ucu
    const boy = Math.hypot(sonra[0] - k[0], sonra[1] - k[1]);
    const [dx, dy] = [(sonra[0] - k[0]) / boy, (sonra[1] - k[1]) / boy];
    const [w, h] = [r * 0.38, r * 0.42];
    kalem.beginPath();
    kalem.moveTo(son[0] - dy * w, son[1] + dx * w);
    kalem.lineTo(son[0] + dy * w, son[1] - dx * w);
    kalem.lineTo(son[0] + dx * h, son[1] + dy * h);
    kalem.fill();
  }
  kalem.restore();
}

/** Kutunun amblemli etiketi; tuvale çizilip doku olarak kullanılır. */
function useYazi(yazi: string, zemin: string, renk: string) {
  const doku = useMemo(() => {
    const tuval = document.createElement("canvas");
    tuval.width = 1024;
    tuval.height = 1000;
    const d = new THREE.CanvasTexture(tuval);
    d.colorSpace = THREE.SRGBColorSpace;
    d.anisotropy = 8;
    return d;
  }, []);
  useEffect(() => {
    let iptal = false;
    const aile = getComputedStyle(document.documentElement).getPropertyValue("--baslik-yazi");
    document.fonts.load(`800 200px ${aile}`, yazi).then(() => {
      if (iptal) return;
      const kalem = (doku.image as HTMLCanvasElement).getContext("2d")!;
      kalem.clearRect(0, 0, 1024, 1000);
      kalem.fillStyle = zemin;
      kalem.beginPath();
      kalem.roundRect(0, 0, 1024, 1000, 110);
      kalem.fill();
      amblemCiz(kalem, 512, 420, 285, renk);
      kalem.fillStyle = renk;
      kalem.font = `800 200px ${aile}`;
      // Uzun yazı da sığsın
      kalem.font = `800 ${Math.min(210, (200 * 800) / kalem.measureText(yazi).width)}px ${aile}`;
      kalem.textAlign = "center";
      kalem.textBaseline = "middle";
      kalem.fillText(yazi, 512, 825);
      doku.needsUpdate = true;
    });
    return () => {
      iptal = true;
    };
  }, [doku, yazi, zemin, renk]);
  useEffect(() => () => doku.dispose(), [doku]);
  return doku;
}

/** Saydam çöp kutusu. Kapak gerçek servo gibi 90° açılır. */
function Kutu({ sinif, doluluk, acik, sinir, bagli, ret }: {
  sinif: Sinif; doluluk: number | null; acik: boolean; sinir: number; bagli: boolean; ret: number | null;
}) {
  const kapak = useRef<THREE.Group>(null);
  const govde = useRef<THREE.Group>(null);
  const hiz = useRef(0);
  const sarsinti = useRef({ ret, kalan: 0 });
  const dolu = doluluk !== null && doluluk >= sinir;
  const ana = !bagli ? GRI : sinif === "Cam" ? YESIL : SARI;
  const uyari = dolu ? KIRMIZI : ana;
  const bant = useYazi(dolu ? "Dolu!" : sinif, uyari, dolu || sinif === "Cam" || !bagli ? "#ffffff" : MURDUM);
  const { x, olcek, uzak } = useDuzen();
  const yaricap = (y: number) => KUTU_ALT + ((KUTU_UST - KUTU_ALT) * y) / KUTU_BOY;
  const sinirY = 0.16 + (sinir / 100) * (KUTU_BOY - 0.2);

  useFrame(({ clock }, dt) => {
    // Yay gibi: kapak hedefe varınca hafifçe sallanıp durur
    const hedef = acik ? THREE.MathUtils.degToRad(-90) : 0;
    const adim = Math.min(dt, 0.033);
    const g = kapak.current!;
    if (sakin()) g.rotation.x = hedef;
    else {
      hiz.current += ((hedef - g.rotation.x) * 70 - hiz.current * 9) * adim;
      g.rotation.x += hiz.current * adim;
      if (g.rotation.x > 0) { // kapanırken kutunun içine girmesin, seksin
        g.rotation.x = 0;
        hiz.current *= -0.3;
      }
    }
    // Dolu kutuya çöp gelince "hayır" der gibi sallanır
    const s = sarsinti.current;
    if (s.ret !== ret) {
      s.ret = ret;
      if (ret) s.kalan = 1.5;
    }
    s.kalan = Math.max(0, s.kalan - dt);
    govde.current!.rotation.z = s.kalan > 0 && s.kalan < 0.9 && !sakin() ? Math.sin(clock.elapsedTime * 34) * 0.05 * s.kalan : 0;
  });

  return (
    <group position={[yonu(sinif) * x, 0, 0]} rotation-y={-yonu(sinif) * Math.atan(x / uzak)} scale={olcek}>
      <group ref={govde}>
        <mesh position-y={0.05} castShadow receiveShadow>
          <cylinderGeometry args={[KUTU_ALT + 0.05, KUTU_ALT + 0.08, 0.12, 48]} />
          <meshPhysicalMaterial color={uyari} roughness={0.3} clearcoat={0.8} />
        </mesh>
        <Icindekiler sinif={sinif} doluluk={doluluk ?? 0} />
        <mesh position-y={KUTU_BOY / 2 + 0.08} renderOrder={2} castShadow>
          <cylinderGeometry args={[KUTU_UST, KUTU_ALT, KUTU_BOY, 48, 1, true]} />
          <meshPhysicalMaterial color={uyari} transparent opacity={0.3} roughness={0.05} clearcoat={1} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
        {/* Doluluk sınırı */}
        <mesh position-y={sinirY} rotation-x={Math.PI / 2}>
          <torusGeometry args={[yaricap(sinirY) + 0.01, 0.022, 12, 64]} />
          <meshStandardMaterial color={dolu ? KIRMIZI : "#ffffff"} />
        </mesh>
        <mesh position-y={0.74} renderOrder={3}>
          <cylinderGeometry args={[yaricap(1.14) + 0.015, yaricap(0.18) + 0.015, 0.96, 40, 1, true, -0.68, 1.36]} />
          <meshPhysicalMaterial map={bant} transparent roughness={0.35} clearcoat={0.6} />
        </mesh>
        <mesh position-y={KUTU_BOY + 0.08} rotation-x={Math.PI / 2} castShadow>
          <torusGeometry args={[KUTU_UST + 0.02, 0.06, 16, 64]} />
          <meshPhysicalMaterial color={uyari} roughness={0.25} clearcoat={0.9} />
        </mesh>
        {/* Servo ve kapağı kaldıran menteşe */}
        <RoundedBox args={[0.42, 0.3, 0.24]} radius={0.04} position={[0, KUTU_BOY, -KUTU_UST - 0.16]} castShadow>
          <meshStandardMaterial color="#1467e0" roughness={0.4} />
        </RoundedBox>
        <group ref={kapak} position={[0, KUTU_BOY + 0.17, -KUTU_UST - 0.04]}>
          <mesh position={[0, 0.03, KUTU_UST + 0.04]} castShadow>
            <cylinderGeometry args={[KUTU_UST + 0.02, KUTU_UST + 0.1, 0.13, 56]} />
            <meshPhysicalMaterial color={uyari} roughness={0.25} clearcoat={0.9} />
          </mesh>
          <mesh position={[0, 0.13, KUTU_UST + 0.04]} castShadow>
            <cylinderGeometry args={[KUTU_UST - 0.24, KUTU_UST - 0.14, 0.08, 48]} />
            <meshPhysicalMaterial color="#ffffff" roughness={0.3} clearcoat={0.8} />
          </mesh>
          <mesh position={[0, 0.24, KUTU_UST + 0.04]} castShadow>
            <sphereGeometry args={[0.13, 28, 28]} />
            <meshPhysicalMaterial color={MURDUM} roughness={0.25} clearcoat={1} />
          </mesh>
        </group>
      </group>
    </group>
  );
}

/** Televizyonun kaidesi; üstündeki ışık kararı gösterir. */
function Kaide({ bagli, cop }: { bagli: boolean; cop: string | null }) {
  const { ayak, kaide } = useDuzen();
  const isik = !bagli ? "#8fa0b0" : cop === "Cam" ? YESIL : cop === "Plastik" ? SARI : cop ? MERCAN : "#8f7bff";
  return (
    <group scale={[kaide, 1, kaide]}>
      <mesh position-y={0.08} castShadow receiveShadow><cylinderGeometry args={[1.25, 1.35, 0.18, 56]} /><meshPhysicalMaterial color={MURDUM} roughness={0.3} clearcoat={0.8} /></mesh>
      <mesh position-y={0.2}><cylinderGeometry args={[1.12, 1.12, 0.08, 56]} /><meshStandardMaterial color={isik} emissive={isik} emissiveIntensity={0.6} /></mesh>
      <mesh position-y={ayak / 2 + 0.1} castShadow><cylinderGeometry args={[0.3, 0.42, ayak, 40]} /><meshPhysicalMaterial color="#ffffff" roughness={0.3} clearcoat={0.8} /></mesh>
    </group>
  );
}

const UCUS = 1.25; // sn
const BEKLE = 0.45; // kapak açılana kadar

/** Televizyondan çıkıp kutusuna atlayan şişe. */
function Cop({ olay, dolulukY }: { olay: Olay | null; dolulukY: Record<Sinif, number> }) {
  const { x: kutuX, olcek, ayak, tepe } = useDuzen();
  const kok = useRef<THREE.Group>(null);
  const ucus = useRef({ id: olay?.id ?? null, sure: -1 });

  useFrame((_, dt) => {
    const g = kok.current!;
    const u = ucus.current;
    if (olay && olay.id !== u.id) Object.assign(u, { id: olay.id, sure: sakin() || olay.tur === "dolu" ? -1 : 0 });
    g.visible = u.sure >= BEKLE && olay !== null;
    if (u.sure < 0 || !olay) return;
    u.sure += Math.min(dt, 0.1);
    const p = THREE.MathUtils.clamp((u.sure - BEKLE) / UCUS, 0, 1);
    const x = yonu(olay.sinif) * kutuX;
    const y0 = ayak + 1.9; // televizyonun ortası; şişe onun arkasından çıkar
    g.position.x = x * THREE.MathUtils.smoothstep(Math.min(1, p * 1.45), 0, 1);
    g.position.y = p < 0.5
      ? THREE.MathUtils.lerp(y0, tepe, Math.sin(p * Math.PI))
      : THREE.MathUtils.lerp(tepe, dolulukY[olay.sinif] * olcek, ((p - 0.5) / 0.5) ** 2);
    g.rotation.z = -Math.sign(x) * p * Math.PI * 2.35;
    if (p === 1) u.sure = -1;
  });

  return (
    <group ref={kok} visible={false} scale={olcek * 1.15}>
      {olay?.sinif === "Cam" ? (
        <mesh geometry={SEKIL.Cam} castShadow>
          <meshPhysicalMaterial color="#0fa958" roughness={0.05} clearcoat={1} transparent opacity={0.88} />
        </mesh>
      ) : (
        <>
          <mesh geometry={SEKIL.Plastik} castShadow><meshPhysicalMaterial color="#4db8ff" roughness={0.15} clearcoat={1} transparent opacity={0.9} /></mesh>
          <mesh geometry={KAPAK_SEKLI} position-y={0.46} castShadow><meshPhysicalMaterial color={KIRMIZI} roughness={0.3} clearcoat={0.7} /></mesh>
          <mesh position-y={0.09}><cylinderGeometry args={[0.196, 0.196, 0.13, 32, 1, true]} /><meshStandardMaterial color="#ffffff" side={THREE.DoubleSide} /></mesh>
        </>
      )}
    </group>
  );
}

function Bulutlar() {
  const grup = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    if (sakin()) return;
    grup.current!.children.forEach((b, i) => {
      b.position.x += dt * (0.12 + i * 0.04);
      if (b.position.x > 17) b.position.x = -17;
    });
  });
  return (
    <group ref={grup}>
      {[[-9, 6.4, -16, 1.1], [0.5, 7.8, -18, 0.9], [9, 6.6, -17, 1.3]].map(([x, y, z, o]) => (
        <group key={x} position={[x, y, z]} scale={o}>
          {[[0, 0, 1], [1.1, -0.15, 0.75], [-1.1, -0.2, 0.7], [0.45, 0.45, 0.75]].map(([cx, cy, r]) => (
            <mesh key={cx} position={[cx, cy, 0]}><sphereGeometry args={[r, 20, 20]} /><meshBasicMaterial color="#ffffff" /></mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

/** Üst üste külahlardan oyuncak ağaç. */
function Agac({ yer, boy = 1, renk }: { yer: [number, number]; boy?: number; renk: string }) {
  return (
    <group position={[yer[0], 0, yer[1]]} scale={boy}>
      <mesh position-y={0.25} castShadow><cylinderGeometry args={[0.13, 0.16, 0.5, 16]} /><meshStandardMaterial color="#8a4f7d" /></mesh>
      {[[0.75, 0.85], [1.35, 0.66], [1.88, 0.46]].map(([y, r]) => (
        <mesh key={y} position-y={y} castShadow><coneGeometry args={[r, 0.95, 32]} /><meshPhysicalMaterial color={renk} roughness={0.4} clearcoat={0.5} /></mesh>
      ))}
    </group>
  );
}

/** Dilimli sıcak hava balonu; yavaşça süzülür. */
function HavaBalonu({ yer, boy, renkler, faz }: { yer: [number, number, number]; boy: number; renkler: [string, string]; faz: number }) {
  const grup = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (sakin()) return;
    const t = clock.elapsedTime * 0.5 + faz;
    grup.current!.position.set(yer[0] + Math.sin(t * 0.6) * 0.5, yer[1] + Math.sin(t) * 0.28, yer[2]);
    grup.current!.rotation.y = t * 0.35;
  });
  return (
    <group ref={grup} position={yer} scale={boy}>
      {Array.from({ length: 10 }, (_, i) => (
        <mesh key={i} scale={[1, 1.12, 1]}>
          <sphereGeometry args={[1, 6, 28, (i * Math.PI) / 5, Math.PI / 5, 0, Math.PI * 0.8]} />
          <meshPhysicalMaterial color={renkler[i % 2]} roughness={0.35} clearcoat={0.6} side={THREE.DoubleSide} />
        </mesh>
      ))}
      {[[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]].map(([x, z]) => (
        <mesh key={`${x}${z}`} position={[x, -1.12, z]}><cylinderGeometry args={[0.014, 0.014, 0.5, 6]} /><meshStandardMaterial color={MURDUM} /></mesh>
      ))}
      <RoundedBox args={[0.5, 0.36, 0.5]} radius={0.06} position-y={-1.5}><meshStandardMaterial color="#c9793f" roughness={0.8} /></RoundedBox>
    </group>
  );
}
function Cicekler() {
  const yerler = useMemo(() => Array.from({ length: 26 }, (_, i) => {
    const x = -8.5 + ((i * 61) % 170) / 10;
    return { x, z: Math.abs(x) < 5.6 ? 3.1 + ((i * 7) % 5) / 10 : -1.6 + ((i * 37) % 45) / 10, renk: [MERCAN, "#ffffff", SARI, KIRMIZI][i % 4] };
  }), []);
  return yerler.map(({ x, z, renk }, i) => (
    <group key={i} position={[x, 0, z]}>
      <mesh position-y={0.09}><cylinderGeometry args={[0.012, 0.012, 0.18, 6]} /><meshStandardMaterial color="#0c7a42" /></mesh>
      <mesh position-y={0.2} scale={[1, 0.6, 1]} castShadow><sphereGeometry args={[0.085, 14, 14]} /><meshStandardMaterial color={renk} /></mesh>
      <mesh position-y={0.245}><sphereGeometry args={[0.035, 10, 10]} /><meshStandardMaterial color={renk === SARI ? "#ffffff" : SARI} /></mesh>
    </group>
  ));
}

/** Nane rengi çayır, krem alan ve mor tepeler. */
function Zemin() {
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position-y={-0.02} receiveShadow><planeGeometry args={[60, 34]} /><meshStandardMaterial color="#8fe3bd" roughness={0.9} /></mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.002} scale={[1.42, 0.68, 1]} receiveShadow><circleGeometry args={[4.4, 72]} /><meshStandardMaterial color={MERCAN} roughness={0.6} /></mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.008} scale={[1.43, 0.67, 1]} receiveShadow><circleGeometry args={[4.2, 72]} /><meshStandardMaterial color="#ffe9d6" roughness={0.6} /></mesh>
      {[[-12, -12, 5.4, "#8c78f2"], [-4.5, -15, 6.8, "#a594ff"], [4, -13, 5, "#9583f7"], [11.5, -14, 6.4, "#b7a8ff"]].map(([x, z, r, renk]) => (
        <mesh key={x} position={[x as number, -2.6, z as number]} scale={[1.6, 1, 1]}><sphereGeometry args={[r as number, 40, 28]} /><meshStandardMaterial color={renk as string} roughness={0.9} /></mesh>
      ))}
    </group>
  );
}
function Park({ bagli, cop, kapak, cam, plastik, sinir, olay }: ParkProps) {
  const ret = olay?.tur === "dolu" ? olay : null;
  const dolulukY = { Cam: 0.35 + ((cam ?? 0) / 100) * 1.2, Plastik: 0.35 + ((plastik ?? 0) / 100) * 1.2 };
  return (
    <Canvas flat shadows="percentage" dpr={[1, 1.5]} gl={{ alpha: true }} camera={{ near: 0.1, far: 60 }} aria-hidden="true">
      <Yansima />
      <Kadraj />
      <hemisphereLight args={["#fff4ff", "#c9b8ff", 1.35]} />
      <directionalLight
        position={[4, 9, 6]} intensity={1.75} color="#fff3d6" castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.02}
        shadow-camera-left={-10} shadow-camera-right={10} shadow-camera-top={9} shadow-camera-bottom={-7}
      />
      <Bulutlar />
      <Zemin />
      <Cicekler />
      <Agac yer={[-9.2, -3]} boy={1.2} renk="#1fb6a6" />
      <Agac yer={[-7.6, -4.6]} boy={1} renk="#ff9d86" />
      <Agac yer={[-4.7, -4.4]} boy={1.05} renk="#1fb6a6" />
      <Agac yer={[4.6, -3.6]} boy={1.15} renk="#ff9d86" />
      <Agac yer={[5.9, -2.2]} boy={0.9} renk="#1fb6a6" />
      <HavaBalonu yer={[-4.6, 5.3, -9]} boy={0.85} renkler={[MERCAN, "#ffffff"]} faz={0} />
      <HavaBalonu yer={[6.2, 5.2, -7]} boy={0.75} renkler={["#ffcc12", "#8f7bff"]} faz={2.4} />
      <Kutu sinif="Cam" doluluk={cam} acik={kapak === "Cam"} sinir={sinir} bagli={bagli} ret={ret?.sinif === "Cam" ? ret.id : null} />
      <Kutu sinif="Plastik" doluluk={plastik} acik={kapak === "Plastik"} sinir={sinir} bagli={bagli} ret={ret?.sinif === "Plastik" ? ret.id : null} />
      <Kaide bagli={bagli} cop={cop} />
      <Cop olay={olay} dolulukY={dolulukY} />
    </Canvas>
  );
}

// Yalnızca sahnede görünen bir değer değişince yeniden kurulur.
export default memo(Park, (a, b) =>
  a.bagli === b.bagli && a.cop === b.cop && a.kapak === b.kapak && a.cam === b.cam && a.plastik === b.plastik &&
  a.sinir === b.sinir && a.olay?.id === b.olay?.id);
