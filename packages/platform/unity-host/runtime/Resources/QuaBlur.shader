// One direction of a Gaussian blur over premultiplied colour. A zero step copies.
Shader "Hidden/QuaEngine/Blur"
{
    Properties { _MainTex ("Texture", 2D) = "black" {} }
    SubShader
    {
        Cull Off
        ZWrite Off
        ZTest Always
        Blend Off
        Pass
        {
            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment frag
            #pragma target 3.0
            #include "UnityCG.cginc"

            sampler2D _MainTex;
            // Distance to the next texel, then the standard deviation in texels, at most 8.
            float4 _Step;

            float4 frag(v2f_img i) : SV_Target
            {
                float4 sum = tex2Dlod(_MainTex, float4(i.uv, 0, 0));
                if (_Step.z <= 0) return sum;
                float total = 1;
                [loop] for (int n = 1; n <= 24; n++)
                {
                    if (n > ceil(_Step.z * 3)) break;
                    float x = n / _Step.z;
                    float weight = exp(-0.5 * x * x);
                    sum += (tex2Dlod(_MainTex, float4(i.uv - _Step.xy * n, 0, 0)) + tex2Dlod(_MainTex, float4(i.uv + _Step.xy * n, 0, 0))) * weight;
                    total += 2 * weight;
                }
                return sum / total;
            }
            ENDCG
        }
    }
}
